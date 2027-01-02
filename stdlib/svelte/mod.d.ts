/// <reference path="../ambient/dom.d.ts" />
/// <reference path="../ambient/svelte-runes.d.ts" />

/**
 * Component mounting, lifecycle hooks, context, and async coordination for Svelte 5.
 *
 * @category Svelte
 */
declare module "svelte" {
  /**
   * Typed `{#snippet ...}` block or raw snippet value rendered via
   * `{@render ...}` or passed as a component prop.
   *
   * @example
   * ```svelte
   * <script lang="ts">
   *   import type { Snippet } from "svelte";
   *
   *   interface Props {
   *     readonly children: Snippet;
   *   }
   *
   *   const { children }: Props = $props();
   * </script>
   *
   * <div class="card">{@render children()}</div>
   * ```
   */
  export type Snippet<Parameters extends readonly unknown[] = readonly []> = (
    ...parameters: Parameters
  ) => unknown;

  /**
   * Options passed to `mount()` when instantiating a Svelte 5 component.
   *
   * @example
   * ```ts
   * import type { MountOptions } from "svelte";
   *
   * const options: MountOptions<{ label: string }> = {
   *   target: document.body,
   *   props: { label: "Save" },
   *   intro: true,
   * };
   * ```
   */
  export interface MountOptions<Props extends Record<string, unknown> = Record<string, unknown>> {
    /**
     * Child node of `target` to insert the component before.
     *
     * @default `undefined`
     */
    readonly anchor?: Node;
    /**
     * Initial context map visible to the root component and its descendants.
     *
     * @default `undefined`
     */
    readonly context?: Map<unknown, unknown>;
    /**
     * Plays `in:` transitions on initial mount when `true`.
     *
     * @default `true`
     */
    readonly intro?: boolean;
    /**
     * Initial component props.
     *
     * @default `undefined`
     */
    readonly props?: Props;
    /** Target element into which the component is mounted. */
    readonly target: Element;
  }

  /**
   * Compiled, mountable Svelte 5 component accepting `Props` and exposing `Exports`.
   *
   * @example
   * ```ts
   * import type { Component } from "svelte";
   * import { mount } from "svelte";
   *
   * function renderWidget(Widget: Component<{ title: string }>, target: Element): void {
   *   mount(Widget, { target, props: { title: "Status" } });
   * }
   * ```
   */
  export type Component<
    Props extends Record<string, any> = Record<string, any>,
    Exports extends Record<string, any> = Record<string, any>,
    Bindings extends string = "",
  > = ((target: Element, props?: Props) => Exports) & {
    readonly __ttunlovSvelteComponent?: true;
    readonly z_$$bindings?: Bindings;
  };

  /**
   * Handle returned by `fork()` representing a speculative off-screen state update
   * that can later be committed to the DOM or discarded.
   */
  export interface Fork {
    /** Applies the forked state updates to the active DOM and resolves once settled. */
    commit(): Promise<void>;
    /** Discards the speculative off-screen batch without mutating the DOM. */
    discard(): void;
  }

  /**
   * Evaluates `fn` inside an off-screen forked batch so async deriveds and
   * components can warm data speculatively without mutating the active DOM.
   *
   * @param fn Callback performing reactive state updates to evaluate off-screen.
   * @returns `Fork` handle supporting `commit()` and `discard()`.
   */
  export function fork(fn: () => void): Fork;

  /**
   * Configuration options accepted by `hydrate()`.
   */
  export interface HydrateOptions<Props extends Record<string, unknown> = Record<string, unknown>> {
    /** Optional Svelte context map seeded onto the hydrated component tree. */
    readonly context?: Map<unknown, unknown>;
    /** Play intro transitions during initial hydration. */
    readonly intro?: boolean;
    /** Props passed to the hydrated component. */
    readonly props?: Props;
    /** Attempt recovery if server HTML mismatches client expectations. */
    readonly recover?: boolean;
    /** DOM element containing the server-rendered HTML to hydrate. */
    readonly target: Element;
  }

  /**
   * Hydrates a server-rendered Svelte 5 component inside `options.target`.
   *
   * @param component Component to hydrate.
   * @param options Hydration configuration (`target`, optional `props`, `context`, `intro`, `recover`).
   * @returns Component `Exports`.
   */
  export function hydrate<
    Props extends Record<string, unknown> = Record<string, unknown>,
    Exports extends Record<string, unknown> = Record<string, unknown>,
  >(component: Component<Props, Exports>, options: HydrateOptions<Props>): Exports;

  /**
   * Instantiates and mounts a Svelte 5 component into `options.target`, scoping
   * `<svelte:window>`, `<svelte:document>`, and `svelte/reactivity/window` to
   * the target's owning `Window` and `Document`.
   *
   * @param component Component to mount.
   * @param options Mount configuration (`target`, optional `props`, `anchor`, `context`, `intro`).
   * @returns Component `Exports`.
   * @example
   * ```ts
   * import { mount, unmount } from "svelte";
   *
   * import { openWindow } from "ttunlov:app/window";
   *
   * import Counter from "./Counter.svelte";
   *
   * await using win = await openWindow({ title: "Counter", width: 480, height: 320 });
   * const instance = mount(Counter, {
   *   target: win.document.body,
   *   props: { initial: 1 },
   * });
   *
   * const { promise: closed, resolve } = Promise.withResolvers<void>();
   * using closeSub = win.onClose(() => {
   *   void unmount(instance).then(resolve);
   * });
   *
   * await closed;
   * console.log(`Closed cleanly (subDisposed=${closeSub.disposed})`);
   * ```
   */
  export function mount<
    Props extends Record<string, unknown> = Record<string, unknown>,
    Exports extends Record<string, unknown> = Record<string, unknown>,
  >(component: Component<Props, Exports>, options: MountOptions<Props>): Exports;

  /**
   * Unmounts a mounted component, running `onDestroy` callbacks and `$effect`
   * cleanups.
   *
   * @param component Instance returned by `mount()`.
   * @param options Optional unmount settings. When `outro` is `true`, awaits `out:` transitions before DOM removal.
   * @returns Promise that resolves once unmounting and any outro transitions finish.
   * @example
   * ```ts
   * import { mount, unmount } from "svelte";
   *
   * import Dialog from "./Dialog.svelte";
   *
   * const instance = mount(Dialog, { target: document.body });
   * await unmount(instance, { outro: true });
   * ```
   */
  export function unmount(
    component: Record<string, unknown>,
    options?: { readonly outro?: boolean },
  ): Promise<void>;

  /**
   * Schedules a callback to run after the component is mounted. A returned
   * synchronous cleanup function runs when the component unmounts.
   *
   * @param fn Post-mount lifecycle callback.
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { onMount } from "svelte";
   *
   *   let seconds = $state(0);
   *
   *   onMount(() => {
   *     const id = setInterval(() => {
   *       seconds += 1;
   *     }, 1000);
   *     return () => {
   *       clearInterval(id);
   *     };
   *   });
   * </script>
   *
   * <p>Elapsed: {seconds}s</p>
   * ```
   */
  export function onMount(fn: () => void | (() => void) | Promise<void | (() => void)>): void;

  /**
   * Schedules a cleanup callback to run immediately before the component unmounts.
   *
   * @param fn Cleanup callback.
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { onDestroy } from "svelte";
   *
   *   const startedAt = Date.now();
   *   onDestroy(() => {
   *     console.log(`Component lived for ${Date.now() - startedAt}ms`);
   *   });
   * </script>
   * ```
   */
  export function onDestroy(fn: () => void): void;

  /**
   * Resolves once pending synchronous state updates have been applied to the DOM.
   *
   * @returns Promise that resolves after pending DOM updates flush.
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { tick } from "svelte";
   *
   *   let label = $state("Initial");
   *   let pEl: HTMLElement | undefined = $state();
   *
   *   async function updateAndRead(): Promise<void> {
   *     label = "Updated";
   *     await tick();
   *     console.log(pEl?.textContent ?? "");
   *   }
   * </script>
   *
   * <p bind:this={pEl}>{label}</p>
   * <button type="button" onclick={() => { void updateAndRead(); }}>Update</button>
   * ```
   */
  export function tick(): Promise<void>;

  /**
   * Synchronously flushes pending reactive updates (and any state mutations
   * performed inside `fn`) to the DOM.
   *
   * @param fn Optional callback whose state mutations flush before returning.
   * @returns Return value of `fn`, or `undefined` when `fn` is omitted.
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { flushSync } from "svelte";
   *
   *   let count = $state(0);
   *   let headingEl: HTMLElement | undefined = $state();
   *
   *   function incrementAndMeasure(): void {
   *     flushSync(() => {
   *       count += 1;
   *     });
   *     console.log(`Updated text: ${headingEl?.textContent ?? ""}`);
   *   }
   * </script>
   *
   * <h1 bind:this={headingEl}>Count: {count}</h1>
   * <button type="button" onclick={incrementAndMeasure}>Increment</button>
   * ```
   */
  export function flushSync<T>(fn?: () => T): T | undefined;

  /**
   * Retrieves the context value associated with `key` from the nearest ancestor
   * component. Must be called during component initialization.
   *
   * @param key Context key (string, symbol, or object).
   * @returns Stored context value `T`, or `undefined` if unset.
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { getContext } from "svelte";
   *
   *   const theme = getContext<{ accent: string }>("theme");
   * </script>
   *
   * <p style:color={theme.accent}>Themed text</p>
   * ```
   */
  export function getContext<T>(key: unknown): T;

  /**
   * Associates `value` with `key` for the current component and all descendants.
   * Must be called during component initialization.
   *
   * @param key Context key.
   * @param value Value to store in context.
   * @returns The stored `value`.
   * @example
   * ```svelte
   * <!-- Provider.svelte -->
   * <script lang="ts">
   *   import type { Snippet } from "svelte";
   *   import { getAllContexts, getContext, hasContext, setContext } from "svelte";
   *
   *   interface Props {
   *     readonly children: Snippet;
   *   }
   *
   *   const { children }: Props = $props();
   *   const THEME_KEY = Symbol("theme");
   *   setContext(THEME_KEY, { accent: "#2563eb" });
   *
   *   console.log(hasContext(THEME_KEY), getContext(THEME_KEY), getAllContexts().size);
   * </script>
   *
   * {@render children()}
   * ```
   */
  export function setContext<T>(key: unknown, value: T): T;

  /**
   * Checks whether `key` was registered via `setContext()` in an ancestor
   * component. Must be called during component initialization.
   *
   * @param key Context key.
   * @returns `true` if `key` is set in context, otherwise `false`.
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { getContext, hasContext } from "svelte";
   *
   *   const label = hasContext("locale") ? getContext<string>("locale") : "en";
   * </script>
   *
   * <p>Locale: {label}</p>
   * ```
   */
  export function hasContext(key: unknown): boolean;

  /**
   * Returns the full map of context entries visible to the current component.
   * Must be called during component initialization.
   *
   * @returns Context `Map` visible to the current component.
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { getAllContexts } from "svelte";
   *
   *   const contexts = getAllContexts();
   *   console.log(contexts.size);
   * </script>
   * ```
   */
  export function getAllContexts<T extends Map<unknown, unknown> = Map<unknown, unknown>>(): T;

  /**
   * Returns an `AbortSignal` tied to the enclosing `$effect` or async `$derived`
   * that aborts whenever it re-runs or unmounts.
   *
   * @returns Scoped `AbortSignal`.
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { getAbortSignal } from "svelte";
   *
   *   let query = $state("svelte");
   *
   *   const results = $derived.by(async (): Promise<string> => {
   *     const res = await fetch(`https://api.example.com/search?q=${encodeURIComponent(query)}`, {
   *       signal: getAbortSignal(),
   *     });
   *     if (!res.ok) {
   *       throw new Error(`HTTP ${res.status}`);
   *     }
   *     return await res.text();
   *   });
   * </script>
   *
   * <input
   *   type="text"
   *   value={query}
   *   oninput={(e) => { query = e.currentTarget.value; }}
   * />
   * <pre>{await results}</pre>
   * ```
   */
  export function getAbortSignal(): AbortSignal;

  /**
   * Registers a reactive effect outside of rune syntax and returns a disposal
   * function that stops the effect and runs any cleanup.
   *
   * @param fn Effect callback, optionally returning a teardown function.
   * @returns Synchronous disposal function.
   * @example
   * ```ts
   * import { effect } from "svelte";
   *
   * const dispose = effect(() => {
   *   console.log("Effect running");
   *   return () => {
   *     console.log("Effect cleaned up");
   *   };
   * });
   *
   * dispose();
   * ```
   */
  export function effect(fn: () => void | (() => void)): () => void;

  /**
   * Returns the owning `Window` bound to the currently active mounted component
   * tree, if any.
   *
   * @returns Owning `Window` handle, or `undefined` outside a mounted tree.
   * @example
   * ```ts
   * import { get_current_window } from "svelte";
   *
   * const currentWindow = get_current_window();
   * console.log(currentWindow !== undefined);
   * ```
   */
  export function get_current_window(): unknown;

  /**
   * Invokes `fn()` without subscribing the enclosing `$derived` or `$effect` to
   * reactive reads performed inside `fn`.
   *
   * @param fn Callback whose reactive reads are not tracked.
   * @returns Return value of `fn`.
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { untrack } from "svelte";
   *
   *   let count = $state(0);
   *   let multiplier = $state(2);
   *
   *   $effect(() => {
   *     const factor = untrack(() => multiplier);
   *     console.log(`count=${count}, snapshot factor=${factor}`);
   *   });
   * </script>
   * ```
   */
  export function untrack<T>(fn: () => T): T;

  /**
   * Resolves once pending reactive updates and in-flight async `$derived` and
   * `<svelte:boundary>` work have settled.
   *
   * @returns Promise that resolves when all pending async work settles.
   * @example
   * ```ts
   * import { settled } from "svelte";
   *
   * async function awaitUIFlush(): Promise<void> {
   *   await settled();
   *   console.log("All async boundaries settled.");
   * }
   *
   * void awaitUIFlush();
   * ```
   */
  export function settled(): Promise<void>;
}

/**
 * `svelte/internal/client`: Internal Svelte 5 client runtime primitives for compiled components.
 *
 * @internal
 */
declare module "svelte/internal/client" {
  export function source<T>(initial: T): { (): T; set(value: T): void };
  export function state<T>(initial: T): { (): T; set(value: T): void };
  export function get<T>(signal: { readonly value?: T; (): T }): T;
  export function set<T>(signal: { set(value: T): void }, value: T): T;
  export function derived<T>(fn: () => T): { (): T };
  export function effect(fn: () => void | (() => void)): () => void;
  export function pre_effect(fn: () => void | (() => void)): () => void;
  export function effect_root(fn: () => void | (() => void)): () => void;
  export function effect_tracking(): boolean;
  export function proxy<T>(value: T): T;
  export function snapshot<T>(value: T): T;
  export function from_html(html: string): () => Element;
  export function from_svg(svg: string): () => Element;
  export function append(target: Node, node: Node): void;
  export function text(initial?: string): Text;
  export function set_text(node: Text, value: unknown): void;
  export function set_attribute(element: Element, name: string, value: unknown): void;
  export function set_class(element: Element, value: string): void;
  export function set_style(element: Element, name: string, value: unknown): void;
  export function delegate(
    eventName: string,
    target: Element,
    handler: (event: Event) => void,
  ): void;
  export function on_destroy(fn: () => void): void;
  export function register_component_css(cssText: string): number;
  export function get_current_document(): Document | null;
  export function get_current_window(): unknown;
  export function mount_component(
    component: (target: Element, props?: Record<string, unknown>) => unknown,
    options: { readonly target: Element; readonly props?: Record<string, unknown> },
  ): Record<string, unknown>;
  export function unmount_component(instance: Record<string, unknown>): Promise<void>;
  export function current_component_context(): unknown;
  export function bind_window_event(eventName: string, handler: (event: Event) => void): void;
  export function bind_document_event(eventName: string, handler: (event: Event) => void): void;
  export function push(props: Record<string, unknown>, runes?: boolean, fn?: unknown): void;
  export function pop<T = unknown>(component?: T): T;
  export function component<C>(
    node: Node,
    getComponent: () => C,
    renderFn: (anchor: Node, component: C) => void,
  ): void;
  export function push_component(props?: Record<string, unknown>): void;
  export function pop_component(): void;
  export function if_block(
    anchor: Node,
    condition: () => boolean,
    renderTrue: (t: Node) => void,
    renderFalse?: (t: Node) => void,
  ): void;
  export function each_block<T>(
    anchor: Node,
    items: () => readonly T[],
    renderItem: (t: Node, item: T, index: number) => void,
  ): void;
  export function await_block<T>(
    anchor: Node,
    promise: () => Promise<T>,
    renderPending: (t: Node) => void,
    renderThen: (t: Node, value: T) => void,
    renderCatch?: (t: Node, error: unknown) => void,
  ): void;
}

/**
 * Reactive collections (`SvelteMap`, `SvelteSet`, `SvelteDate`, `SvelteURL`)
 * and per-window media queries (`MediaQuery`).
 *
 * @category Svelte
 */
declare module "svelte/reactivity" {
  /**
   * Reactive `Map<K, V>` with per-key dependency tracking.
   *
   * `.get(key)` and `.has(key)` track only `key`. `.size`, `.keys()`,
   * `.values()`, and `.entries()` track structural changes. Values are not
   * deeply proxied.
   *
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { SvelteMap } from "svelte/reactivity";
   *
   *   const scores = new SvelteMap<string, number>([
   *     ["alice", 10],
   *     ["bob", 14],
   *   ]);
   *
   *   const leaderScore = $derived(Math.max(0, ...Array.from(scores.values())));
   *
   *   function increment(player: string): void {
   *     scores.set(player, (scores.get(player) ?? 0) + 1);
   *   }
   * </script>
   *
   * <p>High Score: {leaderScore} ({scores.size} players)</p>
   * <ul>
   *   {#each scores as [player, points] (player)}
   *     <li>
   *       {player}: {points}
   *       <button type="button" onclick={() => { increment(player); }}>+1</button>
   *     </li>
   *   {/each}
   * </ul>
   * ```
   */
  export class SvelteMap<K, V> extends Map<K, V> {}

  /**
   * Reactive `Set<T>` with per-value membership tracking.
   *
   * `.has(item)` tracks `item` membership. `.size` and iteration track
   * structural changes.
   *
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { SvelteSet } from "svelte/reactivity";
   *
   *   const allTags: readonly string[] = ["svelte", "typescript", "gpu", "native"];
   *   const selected = new SvelteSet<string>(["svelte", "typescript"]);
   *
   *   function toggleTag(tag: string): void {
   *     if (selected.has(tag)) {
   *       selected.delete(tag);
   *     } else {
   *       selected.add(tag);
   *     }
   *   }
   * </script>
   *
   * <p>Selected ({selected.size}): {Array.from(selected).join(", ") || "none"}</p>
   * <div>
   *   {#each allTags as tag (tag)}
   *     <button
   *       type="button"
   *       aria-pressed={selected.has(tag)}
   *       onclick={() => { toggleTag(tag); }}
   *     >
   *       {tag}
   *     </button>
   *   {/each}
   * </div>
   * ```
   */
  export class SvelteSet<T> extends Set<T> {}

  /**
   * Reactive `Date` subclass whose mutators (`setTime()`, `setSeconds()`,
   * `setFullYear()`, and other `set*` methods) notify reactive readers of `Date`
   * getters.
   *
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { onMount } from "svelte";
   *   import { SvelteDate } from "svelte/reactivity";
   *
   *   const clock = new SvelteDate();
   *   const formatter = new Intl.DateTimeFormat("en-US", {
   *     hour: "2-digit",
   *     minute: "2-digit",
   *     second: "2-digit",
   *   });
   *
   *   const formatted = $derived(formatter.format(clock));
   *
   *   onMount(() => {
   *     const timer = setInterval(() => {
   *       clock.setTime(Date.now());
   *     }, 1000);
   *     return () => {
   *       clearInterval(timer);
   *     };
   *   });
   * </script>
   *
   * <time datetime={clock.toISOString()}>{formatted}</time>
   * ```
   */
  export class SvelteDate extends Date {}

  /**
   * Reactive `URL` subclass. Mutating components (`pathname`, `hash`, `host`,
   * `searchParams`) updates `href`, `search`, and reactive readers.
   *
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { SvelteURL } from "svelte/reactivity";
   *
   *   const endpoint = new SvelteURL("https://api.example.com/v1/items?page=1");
   *
   *   function nextPage(): void {
   *     const current = Number(endpoint.searchParams.get("page") ?? "1");
   *     endpoint.searchParams.set("page", String(current + 1));
   *   }
   * </script>
   *
   * <code>{endpoint.href}</code>
   * <button type="button" onclick={nextPage}>Next Page</button>
   * ```
   */
  export class SvelteURL extends URL {}

  /**
   * Reactive `win.matchMedia(query)` wrapper bound to the owning `Window` of
   * the component tree reading `.current`.
   *
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { MediaQuery } from "svelte/reactivity";
   *
   *   const wideLayout = new MediaQuery("(min-width: 800px)", false);
   *   const darkScheme = new MediaQuery("(prefers-color-scheme: dark)", true);
   *   const reducedMotion = new MediaQuery("(prefers-reduced-motion: reduce)", false);
   * </script>
   *
   * <div data-wide={wideLayout.current} data-dark={darkScheme.current}>
   *   <p>Layout: {wideLayout.current ? "Split Pane" : "Single Column"}</p>
   *   <p>Motion: {reducedMotion.current ? "Reduced" : "Full"}</p>
   * </div>
   * ```
   */
  export class MediaQuery {
    /** Current match state for the active `Window`, or `fallback` outside a mounted tree. */
    readonly current: boolean;
    /**
     * Creates a reactive CSS media query tracker.
     *
     * @param query CSS media query string (for example, `"(min-width: 768px)"`).
     * @param fallback Value returned outside any mounted `Window` tree (for example, during SSR). Defaults to `false`.
     */
    constructor(query: string, fallback?: boolean);
  }
}

/**
 * Reactive viewport dimensions, scroll offsets, window position,
 * scale factor, and network status.
 *
 * @category Svelte
 */
declare module "svelte/reactivity/window" {
  /**
   * Read-only reactive container for window-scoped signals exported by
   * `"svelte/reactivity/window"`.
   */
  export interface ReactiveWindowValue<T> {
    /** Current signal value, or `undefined` outside a mounted window tree. */
    readonly current: T | undefined;
  }
  /**
   * Tracks the owning window viewport width in logical CSS pixels.
   *
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { innerWidth } from "svelte/reactivity/window";
   * </script>
   *
   * <p>Width: {innerWidth.current ?? 0}px</p>
   * ```
   */
  export const innerWidth: ReactiveWindowValue<number>;
  /**
   * Tracks the owning window viewport height in logical CSS pixels.
   *
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { innerHeight } from "svelte/reactivity/window";
   * </script>
   *
   * <p>Height: {innerHeight.current ?? 0}px</p>
   * ```
   */
  export const innerHeight: ReactiveWindowValue<number>;
  /** Tracks the owning window outer frame width in logical CSS pixels. */
  export const outerWidth: ReactiveWindowValue<number>;
  /** Tracks the owning window outer frame height in logical CSS pixels. */
  export const outerHeight: ReactiveWindowValue<number>;
  /** Tracks the owning window outer X coordinate in logical CSS pixels. */
  export const screenLeft: ReactiveWindowValue<number>;
  /** Tracks the owning window outer Y coordinate in logical CSS pixels. */
  export const screenTop: ReactiveWindowValue<number>;
  /** Tracks the owning window horizontal scroll offset in logical CSS pixels. */
  export const scrollX: ReactiveWindowValue<number>;
  /** Tracks the owning window vertical scroll offset in logical CSS pixels. */
  export const scrollY: ReactiveWindowValue<number>;
  /** Tracks the owning window display scale factor. */
  export const devicePixelRatio: ReactiveWindowValue<number>;
  /**
   * Tracks the current network connectivity state from `navigator.onLine`.
   *
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { online } from "svelte/reactivity/window";
   * </script>
   *
   * <p>Network: {online.current ? "Online" : "Offline"}</p>
   * ```
   */
  export const online: { readonly current: boolean };
}

/**
 * Reactive store primitives (`writable`, `readable`, `derived`, `readonly`)
 * and synchronous reading (`get`).
 *
 * @category Svelte
 */
declare module "svelte/store" {
  /**
   * Callback invoked on subscribe and on every store value change.
   *
   * @example
   * ```ts
   * import type { Subscriber } from "svelte/store";
   *
   * const logCount: Subscriber<number> = (value) => {
   *   console.log(`Count: ${value}`);
   * };
   * ```
   */
  export type Subscriber<T> = (value: T) => void;
  /**
   * Synchronous cleanup function returned by `subscribe()` to remove a subscription.
   *
   * @example
   * ```ts
   * import type { Unsubscriber } from "svelte/store";
   * import { writable } from "svelte/store";
   *
   * const count = writable(0);
   * const unsubscribe: Unsubscriber = count.subscribe((value) => {
   *   console.log(value);
   * });
   * unsubscribe();
   * ```
   */
  export type Unsubscriber = () => void;
  /**
   * Pure transform computing the next store value from the current one for `Writable.update()`.
   *
   * @example
   * ```ts
   * import type { Updater } from "svelte/store";
   * import { writable } from "svelte/store";
   *
   * const increment: Updater<number> = (current) => current + 1;
   * const count = writable(0);
   * count.update(increment);
   * ```
   */
  export type Updater<T> = (value: T) => T;
  /**
   * Read-only reactive store contract exposing `subscribe()`.
   *
   * @example
   * ```ts
   * import type { Readable } from "svelte/store";
   *
   * function observeStore(store: Readable<string>): () => void {
   *   return store.subscribe((value) => {
   *     console.log(value);
   *   });
   * }
   * ```
   */
  export interface Readable<T> {
    /**
     * Subscribes to store updates, invoking `run` immediately with the current
     * value and on every subsequent change.
     *
     * @param run Subscriber callback invoked with the latest value.
     * @returns Synchronous `Unsubscriber` removing the subscription.
     */
    subscribe(run: Subscriber<T>): Unsubscriber;
  }
  /**
   * Mutable reactive store extending `Readable<T>` with `set()` and `update()`.
   *
   * @example
   * ```ts
   * import type { Writable } from "svelte/store";
   * import { writable } from "svelte/store";
   *
   * const theme: Writable<"light" | "dark"> = writable("light");
   * theme.set("dark");
   * ```
   */
  export interface Writable<T> extends Readable<T> {
    /**
     * Replaces the current store value and notifies subscribers when it changes.
     *
     * @param value New store value.
     */
    set(value: T): void;
    /**
     * Computes a new value from the current value via `updater` and notifies
     * subscribers when it changes.
     *
     * @param updater Pure transform receiving the current value and returning the next value.
     */
    update(updater: Updater<T>): void;
  }
  /**
   * Creates a read-only `Readable<T>` store whose value is managed internally
   * via `start`.
   *
   * @param value Initial store value.
   * @param start Optional start/stop notifier invoked when the first subscriber attaches. Any returned function runs when the last subscriber unsubscribes.
   * @returns Read-only store `Readable<T>`.
   * @example
   * ```ts
   * import type { Readable } from "svelte/store";
   * import { readable } from "svelte/store";
   *
   * export const clock: Readable<number> = readable<number>(Date.now(), (set) => {
   *   const id = setInterval(() => {
   *     set(Date.now());
   *   }, 1000);
   *   return () => {
   *     clearInterval(id);
   *   };
   * });
   *
   * const stop = clock.subscribe((now) => {
   *   console.log(`Timestamp: ${now}`);
   * });
   * stop();
   * ```
   */
  export function readable<T>(
    value: T,
    start?: (set: Subscriber<T>) => Unsubscriber | void,
  ): Readable<T>;
  /**
   * Creates a mutable `Writable<T>` store with `set`, `update`, and
   * `subscribe` methods.
   *
   * @param value Initial store value.
   * @param start Optional start/stop notifier invoked when the first subscriber attaches. Any returned function runs when the last subscriber unsubscribes.
   * @returns Mutable store `Writable<T>`.
   * @example
   * ```ts
   * import type { Readable } from "svelte/store";
   * import { get, readonly, writable } from "svelte/store";
   *
   * const internalCount = writable(0);
   * export const publicCount: Readable<number> = readonly(internalCount);
   *
   * internalCount.update((n) => n + 1);
   * console.log(get(publicCount)); // 1
   * ```
   */
  export function writable<T>(
    value: T,
    start?: (set: Subscriber<T>) => Unsubscriber | void,
  ): Writable<T>;
  /**
   * Creates a `Readable<U>` store computed from a source `Readable<T>` store.
   *
   * @param store Source `Readable<T>` store.
   * @param fn Derivation callback receiving the source value and returning the derived value.
   * @param initialValue Optional initial value before derivation runs.
   * @returns Derived read-only store `Readable<U>`.
   * @example
   * ```ts
   * import { derived, get, writable } from "svelte/store";
   *
   * const count = writable(2);
   * const doubled = derived(count, ($count) => $count * 2);
   *
   * console.log(get(doubled)); // 4
   * count.set(5);
   * console.log(get(doubled)); // 10
   * ```
   */
  export function derived<T, U>(
    store: Readable<T>,
    fn: (value: T) => U,
    initialValue?: U,
  ): Readable<U>;
  /**
   * Wraps a store in a read-only `Readable<T>` view exposing only `subscribe()`.
   *
   * @param store Source store to wrap.
   * @returns Read-only `Readable<T>` view.
   * @example
   * ```ts
   * import { readonly, writable } from "svelte/store";
   *
   * const internal = writable(1);
   * const external = readonly(internal);
   * console.log(external.subscribe((value) => console.log(value)));
   * ```
   */
  export function readonly<T>(store: Readable<T>): Readable<T>;
  /**
   * Synchronously reads a `Readable<T>` store's current value by subscribing
   * and immediately unsubscribing.
   *
   * @param store Store to read.
   * @returns Current store value `T`.
   * @example
   * ```ts
   * import { get, writable } from "svelte/store";
   *
   * const status = writable("ready");
   * console.log(get(status)); // "ready"
   * ```
   */
  export function get<T>(store: Readable<T>): T;
}

/**
 * Standard easing curves mapping normalized time in `[0, 1]` to eased progress.
 *
 * @category Svelte
 */
declare module "svelte/easing" {
  /**
   * Identity easing curve returning `t` unchanged.
   *
   * @param t Normalized elapsed time in `[0, 1]`.
   * @returns Eased progress value.
   * @example
   * ```ts
   * import { linear } from "svelte/easing";
   *
   * console.log(linear(0.5)); // 0.5
   * ```
   */
  export function linear(t: number): number;
  /**
   * Quadratic (`t^2`) ease-in curve.
   *
   * @param t Normalized elapsed time in `[0, 1]`.
   * @returns Eased progress value.
   */
  export function quadIn(t: number): number;
  /**
   * Quadratic ease-out curve.
   *
   * @param t Normalized elapsed time in `[0, 1]`.
   * @returns Eased progress value.
   */
  export function quadOut(t: number): number;
  /**
   * Quadratic ease-in-out curve.
   *
   * @param t Normalized elapsed time in `[0, 1]`.
   * @returns Eased progress value.
   */
  export function quadInOut(t: number): number;
  /**
   * Cubic (`t^3`) ease-in curve.
   *
   * @param t Normalized elapsed time in `[0, 1]`.
   * @returns Eased progress value.
   */
  export function cubicIn(t: number): number;
  /**
   * Cubic ease-out curve.
   *
   * @param t Normalized elapsed time in `[0, 1]`.
   * @returns Eased progress value.
   * @example
   * ```ts
   * import { cubicOut } from "svelte/easing";
   *
   * console.log(cubicOut(0.5)); // 0.875
   * ```
   */
  export function cubicOut(t: number): number;
  /**
   * Cubic ease-in-out curve.
   *
   * @param t Normalized elapsed time in `[0, 1]`.
   * @returns Eased progress value.
   */
  export function cubicInOut(t: number): number;
  /**
   * Sinusoidal ease-in curve.
   *
   * @param t Normalized elapsed time in `[0, 1]`.
   * @returns Eased progress value.
   */
  export function sineIn(t: number): number;
  /**
   * Sinusoidal ease-out curve.
   *
   * @param t Normalized elapsed time in `[0, 1]`.
   * @returns Eased progress value.
   */
  export function sineOut(t: number): number;
  /**
   * Sinusoidal ease-in-out curve.
   *
   * @param t Normalized elapsed time in `[0, 1]`.
   * @returns Eased progress value.
   */
  export function sineInOut(t: number): number;
  /**
   * Exponential ease-out curve.
   *
   * @param t Normalized elapsed time in `[0, 1]`.
   * @returns Eased progress value.
   */
  export function expoOut(t: number): number;
}

/**
 * Physics-based springs, eased tweens, and reduced-motion preferences for Svelte 5 animations.
 *
 * @category Svelte
 */
declare module "svelte/motion" {
  /**
   * Physics configuration options for `Spring`.
   *
   * @example
   * ```ts
   * import type { SpringOptions } from "svelte/motion";
   *
   * const snappy: SpringOptions = {
   *   stiffness: 0.25,
   *   damping: 0.6,
   *   precision: 0.005,
   * };
   * ```
   */
  export interface SpringOptions {
    /**
     * Damping ratio between `0` and `1`.
     *
     * @default `0.8`
     */
    readonly damping?: number;
    /**
     * Settling threshold below which the spring snaps to its target.
     *
     * @default `0.01`
     */
    readonly precision?: number;
    /**
     * Spring stiffness between `0` and `1`.
     *
     * @default `0.15`
     */
    readonly stiffness?: number;
  }
  /**
   * Reactive spring physics simulator for numbers, arrays of numbers, `Date`
   * instances, or plain objects with numeric properties.
   *
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { Spring } from "svelte/motion";
   *
   *   const coords = new Spring({ x: 50, y: 50 }, { stiffness: 0.12, damping: 0.4 });
   * </script>
   *
   * <div
   *   class="stage"
   *   onpointermove={(e) => { coords.target = { x: e.offsetX, y: e.offsetY }; }}
   * >
   *   <div
   *     class="dot"
   *     style:transform={`translate(${coords.current.x}px, ${coords.current.y}px)`}
   *   ></div>
   * </div>
   * ```
   */
  export class Spring<T> {
    /** Reactive interpolated spring value. */
    current: T;
    /** Target value. Assigning animates `current` toward it. */
    target: T;
    /**
     * Initializes a reactive spring at `value`.
     *
     * @param value Initial spring value.
     * @param options Optional spring physics parameters (`stiffness`, `damping`, `precision`).
     */
    constructor(value: T, options?: SpringOptions);
    /**
     * Animates the spring toward `value` and resolves when settled.
     *
     * @param value Target value to animate toward.
     * @param options Optional update settings. When `instant` is `true`, jumps `current` immediately without animating.
     * @returns Promise that resolves once the spring settles.
     */
    set(value: T, options?: { readonly instant?: boolean }): Promise<void>;
  }
  /**
   * Timing and easing options for `Tween`.
   *
   * @example
   * ```ts
   * import { cubicOut } from "svelte/easing";
   * import type { TweenOptions } from "svelte/motion";
   *
   * const options: TweenOptions<number> = {
   *   delay: 100,
   *   duration: 300,
   *   easing: cubicOut,
   * };
   * ```
   */
  export interface TweenOptions<T> {
    /**
     * Start delay in milliseconds.
     *
     * @default `0`
     */
    readonly delay?: number;
    /**
     * Animation duration in milliseconds.
     *
     * @default `400`
     */
    readonly duration?: number;
    /**
     * Easing function mapping normalized time `[0, 1]` to eased progress `[0, 1]`.
     *
     * @default `linear`
     */
    readonly easing?: (t: number) => number;
  }
  /**
   * Reactive eased value interpolator for runes mode.
   *
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { cubicOut } from "svelte/easing";
   *   import { Tween } from "svelte/motion";
   *
   *   const progress = new Tween(0, { duration: 400, easing: cubicOut });
   * </script>
   *
   * <progress value={progress.current} max="100"></progress>
   * <button type="button" onclick={() => { void progress.set(100); }}>Complete</button>
   * ```
   */
  export class Tween<T> {
    /** Reactive interpolated value. */
    readonly current: T;
    /** Target value. Assigning animates `current` toward it. */
    target: T;
    /**
     * Initializes a reactive tween at `value`.
     *
     * @param value Initial tween value.
     * @param options Optional default timing and easing options (`delay`, `duration`, `easing`).
     */
    constructor(value: T, options?: TweenOptions<T>);
    /**
     * Animates the tween toward `value` with optional per-call option overrides.
     *
     * @param value Target value to interpolate toward.
     * @param options Optional timing and easing overrides for this transition.
     * @returns Promise that resolves when the tween finishes.
     */
    set(value: T, options?: TweenOptions<T>): Promise<void>;
  }
  /**
   * Reactive flag reflecting the user's `prefers-reduced-motion: reduce`
   * preference.
   *
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { prefersReducedMotion } from "svelte/motion";
   * </script>
   *
   * <p>Motion mode: {prefersReducedMotion.current ? "Reduced" : "Full"}</p>
   * ```
   */
  export const prefersReducedMotion: { readonly current: boolean };
}

/**
 * Built-in DOM transitions (`fade`, `slide`, `fly`, `scale`) for Svelte transition directives.
 *
 * @category Svelte
 */
declare module "svelte/transition" {
  /**
   * Return object of transition functions describing timing, easing, and
   * generated CSS declarations.
   */
  export interface TransitionConfig {
    /**
     * Generates CSS declarations for progress `t` (`0`–`1`) and inverse progress `u` (`1 - t`).
     *
     * @default `undefined`
     */
    readonly css?: (t: number, u: number) => string;
    /**
     * Start delay in milliseconds.
     *
     * @default `0`
     */
    readonly delay?: number;
    /**
     * Transition duration in milliseconds.
     *
     * @default `400`
     */
    readonly duration?: number;
    /**
     * Easing curve mapping progress `t` in `[0, 1]` to eased progress.
     *
     * @default `linear`
     */
    readonly easing?: (t: number) => number;
  }
  /**
   * Animates `opacity` between `0` and the element's computed opacity.
   *
   * @param node Target DOM element.
   * @param params Optional transition parameters (`delay` default `0`, `duration` default `400`, `easing` default `linear`).
   * @returns Transition configuration for Svelte's transition runner.
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { fade } from "svelte/transition";
   *
   *   let isVisible = $state(true);
   * </script>
   *
   * {#if isVisible}
   *   <p transition:fade={{ duration: 200 }}>Fading content</p>
   * {/if}
   * ```
   */
  export function fade(
    node: Element,
    params?: {
      readonly delay?: number;
      readonly duration?: number;
      readonly easing?: (t: number) => number;
    },
  ): TransitionConfig;
  /**
   * Slides `node` open or closed along the `"y"` (height) or `"x"` (width) axis.
   *
   * @param node Target DOM element.
   * @param params Optional transition parameters (`delay` default `0`, `duration` default `400`, `easing` default `cubicOut`, `axis` default `"y"`).
   * @returns Transition configuration for Svelte's transition runner.
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { slide } from "svelte/transition";
   *
   *   let isOpen = $state(true);
   * </script>
   *
   * {#if isOpen}
   *   <div transition:slide={{ axis: "y", duration: 250 }}>Panel body</div>
   * {/if}
   * ```
   */
  export function slide(
    node: Element,
    params?: {
      readonly delay?: number;
      readonly duration?: number;
      readonly easing?: (t: number) => number;
      readonly axis?: "x" | "y";
    },
  ): TransitionConfig;
  /**
   * Animates `transform` (`x` and `y` translation offset) and `opacity` on `node`.
   *
   * @param node Target DOM element.
   * @param params Optional transition parameters (`delay` default `0`, `duration` default `400`, `easing` default `cubicOut`, `x` default `0`, `y` default `0`, `opacity` default `0`).
   * @returns Transition configuration for Svelte's transition runner.
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { fly } from "svelte/transition";
   *
   *   let showToast = $state(true);
   * </script>
   *
   * {#if showToast}
   *   <div transition:fly={{ y: 20, duration: 300 }}>Saved</div>
   * {/if}
   * ```
   */
  export function fly(
    node: Element,
    params?: {
      readonly delay?: number;
      readonly duration?: number;
      readonly easing?: (t: number) => number;
      readonly x?: number;
      readonly y?: number;
      readonly opacity?: number;
    },
  ): TransitionConfig;
  /**
   * Animates `transform: scale(...)` and `opacity` on `node`.
   *
   * @param node Target DOM element.
   * @param params Optional transition parameters (`delay` default `0`, `duration` default `400`, `easing` default `cubicOut`, `start` default `0`, `opacity` default `0`).
   * @returns Transition configuration for Svelte's transition runner.
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { scale } from "svelte/transition";
   *
   *   let isOpen = $state(true);
   * </script>
   *
   * {#if isOpen}
   *   <div transition:scale={{ start: 0.9, duration: 200 }}>Modal</div>
   * {/if}
   * ```
   */
  export function scale(
    node: Element,
    params?: {
      readonly delay?: number;
      readonly duration?: number;
      readonly easing?: (t: number) => number;
      readonly start?: number;
      readonly opacity?: number;
    },
  ): TransitionConfig;
}

/**
 * Typed DOM event listener helper (`on`) returning a synchronous unsubscribe function.
 *
 * @category Svelte
 */
declare module "svelte/events" {
  /**
   * Attaches an event listener to `target`, preserving Svelte's delegated event
   * ordering, and returns a synchronous cleanup function.
   *
   * @param target Any `EventTarget` (for example, `Element`, `win.document`, or `globalThis`).
   * @param type Event name (for example, `"click"`, `"keydown"`, or `"resize"`).
   * @param handler Event listener callback.
   * @param options Optional `AddEventListenerOptions` (`capture`, `once`, `passive`, `signal`) or capture boolean.
   * @returns Synchronous `() => void` unsubscribe function.
   * @example
   * ```svelte
   * <script lang="ts">
   *   import { on } from "svelte/events";
   *
   *   let containerEl: HTMLElement | undefined = $state();
   *   let keyCount = $state(0);
   *
   *   $effect(() => {
   *     const doc = containerEl?.ownerDocument;
   *     if (doc === undefined) {
   *       return;
   *     }
   *
   *     const off = on(doc, "keydown", (event: KeyboardEvent) => {
   *       if (event.key === "Escape") {
   *         keyCount += 1;
   *       }
   *     });
   *
   *     return off;
   *   });
   * </script>
   *
   * <div bind:this={containerEl}>
   *   <p>Escape presses in this document: {keyCount}</p>
   * </div>
   * ```
   */
  export function on<T extends Event = Event>(
    target: EventTarget,
    type: string,
    handler: (event: T) => void,
    options?: AddEventListenerOptions | boolean,
  ): () => void;
}

/**
 * TypeScript types for Svelte `use:` element actions.
 *
 * @category Svelte
 */
declare module "svelte/action" {
  /**
   * Lifecycle hooks optionally returned by a `use:` `Action`.
   *
   * @example
   * ```ts
   * import type { ActionReturn } from "svelte/action";
   *
   * const hooks: ActionReturn<string> = {
   *   update(nextLabel) {
   *     console.log(`Updated: ${nextLabel}`);
   *   },
   *   destroy() {
   *     console.log("Destroyed");
   *   },
   * };
   * ```
   */
  export interface ActionReturn<
    Parameter = undefined,
    Attributes extends Record<string, unknown> = Record<string, unknown>,
  > {
    /**
     * Runs when the element unmounts from the DOM.
     *
     * @default `undefined`
     */
    destroy?: () => void;
    /**
     * Runs when the `use:action={parameter}` argument changes.
     *
     * @param parameter Updated parameter value passed to the action directive.
     * @default `undefined`
     */
    update?: (parameter: Parameter) => void;
  }

  /**
   * Element action function signature for `use:myAction={parameter}` directives.
   *
   * @param node Target DOM element to attach behavior to.
   * @param args Optional or required action parameter matching `Parameter`.
   * @returns Optional `ActionReturn` lifecycle hooks (`update`, `destroy`).
   * @example
   * ```ts
   * import type { Action, ActionReturn } from "svelte/action";
   *
   * export const trackLabel: Action<HTMLElement, string> = (
   *   node: HTMLElement,
   *   initialText: string,
   * ): ActionReturn<string> => {
   *   node.setAttribute("data-label", initialText);
   *   return {
   *     update(nextText: string): void {
   *       node.setAttribute("data-label", nextText);
   *     },
   *     destroy(): void {
   *       node.removeAttribute("data-label");
   *     },
   *   };
   * };
   * ```
   */
  export type Action<
    Element = HTMLElement,
    Parameter = undefined,
    Attributes extends Record<string, unknown> = Record<string, unknown>,
  > = (
    node: Element,
    ...args: undefined extends Parameter ? [parameter?: Parameter] : [parameter: Parameter]
  ) => void | ActionReturn<Parameter, Attributes>;
}

/**
 * Element layout animation helpers (`flip`) for keyed `{#each}` blocks.
 *
 * @category Svelte
 */
declare module "svelte/animate" {
  /**
   * Return object of an `animate:` directive function describing timing,
   * easing, generated CSS declarations, and per-frame callbacks.
   *
   * @example
   * ```ts
   * import type { AnimationConfig } from "svelte/animate";
   *
   * const config: AnimationConfig = {
   *   duration: 200,
   *   css(t) {
   *     return `opacity: ${t}`;
   *   },
   * };
   * ```
   */
  export interface AnimationConfig {
    /**
     * Generates CSS declarations for progress `t` (`0`–`1`) and inverse progress `u` (`1 - t`).
     *
     * @default `undefined`
     */
    readonly css?: (t: number, u: number) => string;
    /**
     * Start delay in milliseconds.
     *
     * @default `0`
     */
    readonly delay?: number;
    /**
     * Animation duration in milliseconds.
     *
     * @default `400`
     */
    readonly duration?: number;
    /**
     * Easing curve mapping normalized progress `t` in `[0, 1]` to eased progress.
     *
     * @default `linear`
     */
    readonly easing?: (t: number) => number;
    /**
     * Per-frame callback invoked with progress `t` (`0`–`1`) and inverse progress `u` (`1 - t`).
     *
     * @default `undefined`
     */
    readonly tick?: (t: number, u: number) => void;
  }

  /**
   * Configuration options for `flip()`.
   *
   * @example
   * ```ts
   * import type { FlipParams } from "svelte/animate";
   * import { cubicOut } from "svelte/easing";
   *
   * const params: FlipParams = {
   *   delay: 0,
   *   duration: 250,
   *   easing: cubicOut,
   * };
   * ```
   */
  export interface FlipParams {
    /**
     * Start delay in milliseconds.
     *
     * @default `0`
     */
    readonly delay?: number;
    /**
     * Duration in milliseconds, or a function receiving the pixel travel distance.
     *
     * @default `(distance) => Math.sqrt(distance) * 120`
     */
    readonly duration?: number | ((distance: number) => number);
    /**
     * Easing curve mapping normalized progress `t` in `[0, 1]` to eased progress.
     *
     * @default `cubicOut`
     */
    readonly easing?: (t: number) => number;
  }

  /**
   * FLIP-animates a keyed element's `transform` smoothly between its previous
   * (`from`) and new (`to`) bounding boxes when items reorder, insert, or remove.
   *
   * @param node Target DOM element to animate.
   * @param animation Previous (`from`) and new (`to`) `DOMRect` measurements.
   * @param params Optional timing and easing parameters (`delay`, `duration`, `easing`).
   * @returns `AnimationConfig` consumed by Svelte's animation runner.
   * @example
   * ```ts
   * import { flip } from "svelte/animate";
   * import { cubicOut } from "svelte/easing";
   *
   * function animateItem(node: Element, from: DOMRect, to: DOMRect): void {
   *   const config = flip(node, { from, to }, { duration: 250, easing: cubicOut });
   *   console.log(`Animating for ${config.duration ?? 0}ms`);
   * }
   * ```
   */
  export function flip(
    node: Element,
    animation: { readonly from: DOMRect; readonly to: DOMRect },
    params?: FlipParams,
  ): AnimationConfig;
}

/**
 * Reactive element attachment primitives (`Attachment`, `createAttachmentKey`, `fromAction`).
 *
 * @category Svelte
 */
declare module "svelte/attachments" {
  import type { Action } from "svelte/action";

  /**
   * Reactive setup callback executed inside an effect when `element` mounts.
   * Any returned cleanup function runs before re-execution or unmount.
   *
   * @param element Mounted target element matching `T`.
   * @returns Optional synchronous teardown callback.
   * @example
   * ```ts
   * import type { Attachment } from "svelte/attachments";
   *
   * const autofocus: Attachment<HTMLElement> = (element) => {
   *   element.focus();
   * };
   * ```
   */
  export type Attachment<T extends EventTarget = Element> = (element: T) => void | (() => void);

  /**
   * Creates a unique `symbol` key for spreading an `Attachment` into element
   * props via `{...props}`.
   *
   * @returns Unique attachment property `symbol`.
   * @example
   * ```ts
   * import type { Attachment } from "svelte/attachments";
   * import { createAttachmentKey } from "svelte/attachments";
   *
   * function tooltip(text: string): Attachment<HTMLElement> {
   *   return (element: HTMLElement) => {
   *     element.setAttribute("title", text);
   *     return () => {
   *       element.removeAttribute("title");
   *     };
   *   };
   * }
   *
   * const buttonProps = {
   *   type: "button" as const,
   *   [createAttachmentKey()]: tooltip("Save changes"),
   * };
   * ```
   */
  export function createAttachmentKey(): symbol;

  /**
   * Adapts a parameterized `"svelte/action"` `Action` into a Svelte 5
   * `Attachment` for use with `{@attach ...}`.
   *
   * @param action Action accepting `(element, parameter)`.
   * @param getParameter Reactive getter returning the current action parameter.
   * @returns Equivalent `Attachment<E>`.
   * @example
   * ```ts
   * import type { ActionReturn } from "svelte/action";
   * import { fromAction } from "svelte/attachments";
   *
   * function setAriaLabel(node: HTMLElement, label: string): ActionReturn<string> {
   *   node.setAttribute("aria-label", label);
   *   return {
   *     update(nextLabel: string): void {
   *       node.setAttribute("aria-label", nextLabel);
   *     },
   *   };
   * }
   *
   * const attachment = fromAction(setAriaLabel, () => "Close dialog");
   * ```
   */
  export function fromAction<E extends EventTarget, T>(
    action:
      | Action<E, T>
      | ((
          element: E,
          argument: T,
        ) => void | { update?: (argument: T) => void; destroy?: () => void }),
    getParameter: () => T,
  ): Attachment<E>;

  /**
   * Adapts a parameterless `"svelte/action"` `Action` into a Svelte 5
   * `Attachment` for use with `{@attach ...}`.
   *
   * @param action Action accepting only `(element)`.
   * @returns Equivalent `Attachment<E>`.
   * @example
   * ```ts
   * import { fromAction } from "svelte/attachments";
   *
   * function highlight(node: HTMLElement): { destroy(): void } {
   *   node.setAttribute("data-active", "true");
   *   return {
   *     destroy() {
   *       node.removeAttribute("data-active");
   *     },
   *   };
   * }
   *
   * const attachment = fromAction(highlight);
   * ```
   */
  export function fromAction<E extends EventTarget>(
    action: Action<E, undefined> | ((element: E) => void | { destroy?: () => void }),
  ): Attachment<E>;
}

/**
 * TypeScript attribute, event handler, and class-binding types for Svelte 5 elements.
 *
 * @category Svelte
 */
declare module "svelte/elements" {
  import type { Snippet } from "svelte";

  /**
   * Base event handler and `children` snippet attributes shared by HTML and SVG
   * elements.
   */
  export interface DOMAttributes<T extends EventTarget> {
    /** Default children snippet rendered inside the element. */
    children?: Snippet;
    /** Blur event handler. */
    onblur?: FocusEventHandler<T> | null;
    /** Click event handler. */
    onclick?: MouseEventHandler<T> | null;
    /** Focus event handler. */
    onfocus?: FocusEventHandler<T> | null;
    /** Key-down event handler. */
    onkeydown?: KeyboardEventHandler<T> | null;
    /** Key-up event handler. */
    onkeyup?: KeyboardEventHandler<T> | null;
    /** Pointer-down event handler. */
    onpointerdown?: PointerEventHandler<T> | null;
    /** Pointer-move event handler. */
    onpointermove?: PointerEventHandler<T> | null;
    /** Pointer-up event handler. */
    onpointerup?: PointerEventHandler<T> | null;
    /** Additional custom, `data-*`, or element-specific attributes. */
    [key: string]: unknown;
  }

  /**
   * HTML element attributes extending `AriaAttributes` and `DOMAttributes`.
   */
  export interface HTMLAttributes<T extends EventTarget> extends AriaAttributes, DOMAttributes<T> {
    /** Reactive or static CSS class binding. */
    class?: ClassValue | null;
    /** Unique element identifier attribute. */
    id?: string | null;
    /** Inline CSS style string. */
    style?: string | null;
    /** Keyboard navigation tab order index. */
    tabindex?: number | null;
    /** Advisory tooltip text. */
    title?: string | null;
  }

  /**
   * Mapping from HTML tag names (`"button"`, `"div"`, `"input"`, and custom
   * tags) to their attribute interfaces.
   */
  export interface SvelteHTMLElements {
    /** Attributes for `<button>` elements. */
    button: HTMLAttributes<HTMLElement> & {
      /** Disables user interaction when `true`. */
      disabled?: boolean | null;
      /** Button behavior type. */
      type?: "submit" | "reset" | "button" | null;
    };
    /** Attributes for `<div>` elements. */
    div: HTMLAttributes<HTMLElement>;
    /** Attributes for `<input>` elements. */
    input: HTMLAttributes<HTMLElement> & {
      /** Checked state for checkbox and radio inputs. */
      checked?: boolean | null;
      /** Disables user interaction when `true`. */
      disabled?: boolean | null;
      /** Placeholder hint text. */
      placeholder?: string | null;
      /** Input control type. */
      type?: string | null;
      /** Current input value. */
      value?: string | number | null;
    };
    /** Fallback attributes for any other HTML element tag. */
    [tag: string]: HTMLAttributes<HTMLElement>;
  }

  /**
   * SVG element attributes extending `AriaAttributes` and `DOMAttributes`.
   */
  export interface SVGAttributes<T extends EventTarget> extends AriaAttributes, DOMAttributes<T> {
    /** Reactive or static CSS class binding. */
    class?: ClassValue | null;
    /** SVG fill paint value. */
    fill?: string | null;
    /** SVG stroke paint value. */
    stroke?: string | null;
    /** SVG coordinate system `viewBox` string. */
    viewBox?: string | null;
  }

  /**
   * WAI-ARIA `aria-*` and `role` attributes accepted on HTML and SVG elements.
   */
  export type AriaAttributes = {
    /** Indicates whether the element is hidden from assistive technologies. */
    "aria-hidden"?: boolean | "true" | "false" | null;
    /** Accessible name string for the element. */
    "aria-label"?: string | null;
    /** Pressed state for toggle buttons. */
    "aria-pressed"?: boolean | "true" | "false" | "mixed" | null;
    /** Explicit WAI-ARIA role name. */
    role?: string | null;
  };

  /**
   * Values accepted by `class={...}` bindings in Svelte 5 templates (`string`,
   * arrays, boolean record maps, `false`, `null`, and `undefined`).
   *
   * @example
   * ```ts
   * import type { ClassValue } from "svelte/elements";
   *
   * const classes: ClassValue = ["button", { active: true, disabled: false }];
   * ```
   */
  export type ClassValue =
    | string
    | null
    | undefined
    | false
    | Record<string, boolean | null | undefined>
    | readonly ClassValue[];

  /**
   * DOM event callback binding `event.currentTarget` to `EventTarget & T`.
   */
  export type EventHandler<E extends Event = Event, T extends EventTarget = Element> = (
    event: E & { currentTarget: EventTarget & T },
  ) => unknown;

  /** `EventHandler` specialized for `FocusEvent`. */
  export type FocusEventHandler<T extends EventTarget> = EventHandler<FocusEvent, T>;
  /** `EventHandler` specialized for `KeyboardEvent`. */
  export type KeyboardEventHandler<T extends EventTarget> = EventHandler<KeyboardEvent, T>;
  /** `EventHandler` specialized for `MouseEvent`. */
  export type MouseEventHandler<T extends EventTarget> = EventHandler<MouseEvent, T>;
  /** `EventHandler` specialized for `PointerEvent`. */
  export type PointerEventHandler<T extends EventTarget> = EventHandler<PointerEvent, T>;
}

/**
 * Migration helpers for Svelte 4 event modifiers, class components, and reactive statements.
 *
 * @category Svelte
 */
declare module "svelte/legacy" {
  import type { Component } from "svelte";

  /**
   * Wraps a Svelte 5 `Component` in a Svelte 4-compatible class constructor
   * exposing `$set()`, `$on()`, and `$destroy()`.
   *
   * @param component Svelte 5 component to wrap.
   * @returns Class constructor mounting the component into `options.target`.
   * @example
   * ```ts
   * import { asClassComponent } from "svelte/legacy";
   *
   * import LegacyButton from "./LegacyButton.svelte";
   *
   * const ButtonClass = asClassComponent(LegacyButton);
   * const instance = new ButtonClass({
   *   target: document.body,
   *   props: { label: "Save" },
   * });
   * instance.$destroy();
   * ```
   */
  export function asClassComponent<
    Props extends Record<string, unknown>,
    Exports extends Record<string, unknown>,
  >(
    component: Component<Props, Exports>,
  ): new (options: { readonly target: Document | Element; readonly props?: Props }) => Exports & {
    $set(props: Partial<Props>): void;
    $on(type: string, callback: (event: CustomEvent<unknown>) => void): () => void;
    $destroy(): void;
  };

  /**
   * Creates a `bubble(type)` helper factory for forwarding DOM events to parent
   * components in migrated Svelte 4 code.
   *
   * @returns Factory taking an event type name and returning an event handler.
   */
  export function createBubbler(): (type: string) => (event: Event) => void;

  /**
   * Composes multiple event handlers so they execute sequentially on the same
   * event.
   *
   * @param eventHandlers Ordered event handler callbacks to invoke.
   * @returns Combined event handler invoking each callback in order.
   */
  export function handlers<E extends Event = Event>(
    ...eventHandlers: readonly ((event: E) => unknown)[]
  ): (event: E) => void;

  /**
   * Marks an event listener as non-passive (`passive: false`).
   *
   * @param handler Event handler to wrap.
   * @returns Wrapped event handler.
   */
  export function nonpassive<E extends Event>(
    handler: (event: E) => unknown,
  ): (event: E) => unknown;

  /**
   * Wraps an event handler so it runs at most once per attachment.
   *
   * @param handler Event handler to wrap.
   * @returns Wrapped event handler.
   */
  export function once<E extends Event>(handler: (event: E) => unknown): (event: E) => unknown;

  /**
   * Marks an event listener as passive (`passive: true`).
   *
   * @param handler Event handler to wrap.
   * @returns Wrapped event handler.
   */
  export function passive<E extends Event>(handler: (event: E) => unknown): (event: E) => unknown;

  /**
   * Calls `event.preventDefault()` before invoking `handler`.
   *
   * @param handler Event handler to wrap.
   * @returns Wrapped event handler.
   * @example
   * ```ts
   * import { preventDefault } from "svelte/legacy";
   *
   * const handleSubmit = preventDefault((event: Event) => {
   *   console.log("Handled without default submission:", event.type);
   * });
   * ```
   */
  export function preventDefault<E extends Event>(
    handler: (event: E) => unknown,
  ): (event: E) => unknown;

  /**
   * Runs a synchronous side-effect callback inside `$effect.pre()` to migrate
   * Svelte 4 `$:` reactive statements.
   *
   * @param callback Side-effect callback to execute before DOM updates.
   */
  export function run(callback: () => void): void;

  /**
   * Invokes `handler` only when `event.target === event.currentTarget`.
   *
   * @param handler Event handler to wrap.
   * @returns Wrapped event handler.
   */
  export function self<E extends Event>(handler: (event: E) => unknown): (event: E) => unknown;

  /**
   * Calls `event.stopImmediatePropagation()` before invoking `handler`.
   *
   * @param handler Event handler to wrap.
   * @returns Wrapped event handler.
   */
  export function stopImmediatePropagation<E extends Event>(
    handler: (event: E) => unknown,
  ): (event: E) => unknown;

  /**
   * Calls `event.stopPropagation()` before invoking `handler`.
   *
   * @param handler Event handler to wrap.
   * @returns Wrapped event handler.
   */
  export function stopPropagation<E extends Event>(
    handler: (event: E) => unknown,
  ): (event: E) => unknown;

  /**
   * Invokes `handler` only when `event.isTrusted` is `true`.
   *
   * @param handler Event handler to wrap.
   * @returns Wrapped event handler.
   */
  export function trusted<E extends Event>(handler: (event: E) => unknown): (event: E) => unknown;
}

/** @internal */
declare module "svelte/internal/flags/async" {}

/**
 * Synchronous server-side HTML rendering (`render`) for Svelte 5 components.
 *
 * @category Svelte
 */
declare module "svelte/server" {
  import type { Component } from "svelte";

  /**
   * Synchronous HTML output fields produced by `render()`.
   *
   * @example
   * ```ts
   * import type { SyncRenderOutput } from "svelte/server";
   *
   * function formatPage(output: SyncRenderOutput): string {
   *   return `<!doctype html><html><head>${output.head}</head><body>${output.body}</body></html>`;
   * }
   * ```
   */
  export interface SyncRenderOutput {
    /** Rendered component body HTML (alias of `html`). */
    readonly body: string;
    /** Markup rendered inside `<svelte:head>` and any rendered component `<style>` blocks. */
    readonly head: string;
    /** Rendered component markup HTML. */
    readonly html: string;
  }

  /**
   * Rendered HTML output returned by `render()`.
   *
   * Also implements `PromiseLike<SyncRenderOutput>` so callers can `await render(...)`
   * when rendering async Svelte 5 components.
   *
   * @example
   * ```ts
   * import type { RenderOutput } from "svelte/server";
   *
   * async function readBody(output: RenderOutput): Promise<string> {
   *   const resolved = await output;
   *   return resolved.body;
   * }
   * ```
   */
  export interface RenderOutput extends SyncRenderOutput, PromiseLike<SyncRenderOutput> {}

  /**
   * Renders a Svelte 5 component to `RenderOutput` HTML strings without a DOM,
   * suitable for HTTP responses or client hydration.
   *
   * @param component Component to render.
   * @param options Optional rendering configuration (`props`, `context`, `idPrefix`).
   * @returns Rendered `head`, `html`, and `body` markup strings.
   * @example
   * ```ts
   * import { render } from "svelte/server";
   *
   * import ReportView from "./ReportView.svelte";
   *
   * const output = render(ReportView, {
   *   props: { title: "Monthly Summary" },
   * });
   *
   * const fullHTML = `<!doctype html><html><head>${output.head}</head><body>${output.body}</body></html>`;
   * console.log(`Rendered ${fullHTML.length} bytes`);
   * ```
   */
  export function render<Props extends Record<string, any>, Exports extends Record<string, any>>(
    component: Component<Props, Exports, any>,
    options?: {
      readonly props?: Props;
      readonly context?: Map<unknown, unknown>;
      readonly idPrefix?: string;
    },
  ): RenderOutput;
}

// Ambient helper declarations consumed by `rsvelte` TypeScript projection (`emit_virtual_tsx`)
// during Stage 1 `tsrs` type-checking of `.svelte` components.
/** @internal */
declare namespace svelteHTML {
  function createElement(tag: string, props: Record<string, any>): any;
  function mapElementTag(tag: string): any;
}
/** @internal */
type ATypedSvelteComponent = Record<string, any>;
/** @internal */
type ConstructorOfATypedSvelteComponent = new (options: any) => ATypedSvelteComponent;
/** @internal */
type __sveltets_2_IsomorphicComponent<
  Props extends Record<string, any> = Record<string, any>,
  Events extends Record<string, any> = Record<string, any>,
  Slots = Record<string, any>,
  Exports extends Record<string, any> = Record<string, any>,
  Bindings extends string = "",
> = import("svelte").Component<Props, Exports, Bindings> & {
  readonly $$events_def?: Events;
  readonly $$slot_def?: Slots;
};
/** @internal */
type __sveltets_2_PropsWithChildren<Props, Slots> = Props & {
  readonly $$slots?: Slots;
  readonly children?: import("svelte").Snippet<any[]>;
};
/** @internal */
type __rsvelte_each_value<T> = 0 extends 1 & T
  ? T
  : T extends ArrayLike<infer Value>
    ? Value
    : T extends Iterable<infer Value>
      ? Value
      : never;
/** @internal */
declare function __rsvelte_each<T extends ArrayLike<unknown> | Iterable<unknown>>(
  values: T | null | undefined,
): Iterable<__rsvelte_each_value<T>>;
/** @internal */
declare function __rsvelte_component<
  C extends
    | ConstructorOfATypedSvelteComponent
    | import("svelte").Component<any, any, any>
    | null
    | undefined,
>(
  component: C,
): NonNullable<
  C extends { __rsvelte_instance: any }
    ? C
    : C extends new (options: any) => { $$prop_def: any }
      ? C
      : C extends import("svelte").Component<
            infer Props extends Record<string, any>,
            infer Exports extends Record<string, any>,
            any
          >
        ? (new (options: { target: any; props: Props }) => Exports) & Pick<C, keyof C>
        : never
>;
/** @internal */
declare const __rsvelte_children: () => any;
/** @internal */
declare const __rsvelte_any_component: any;
/** @internal */
declare const __rsvelte_any_node: any;
/** @internal */
declare function __rsvelte_slots<Slots = Record<string, Record<string, any>>>(): <
  Name extends keyof Slots,
>(
  name: Name,
  attributes: Slots[Name],
) => Record<string, any>;
/** @internal */
declare const __rsvelte_snippet_return: any;
/** @internal */
declare function __rsvelte_slot_flags<Key extends string>(): Record<Key, boolean>;
/** @internal */
declare function __rsvelte_component_props<C extends new (options: any) => unknown>(
  component: C,
): NonNullable<ConstructorParameters<C>[0]["props"]> & Record<string, any>;
/** @internal */
declare function __rsvelte_instance<C>(component: C): any;
/** @internal */
declare function __rsvelte_constructed<C, Constructed>(
  component: C,
  constructed: Constructed,
): C extends { __rsvelte_instance: any } ? Constructed : ReturnType<typeof __rsvelte_instance<C>>;
/** @internal */
declare function __rsvelte_bindings<C>(component: C): {
  $$bindings: C extends { z_$$bindings?: infer Bindings extends string } ? Bindings : string;
};
/** @internal */
declare function __rsvelte_target(): any;
/** @internal */
declare function __rsvelte_export_component<
  Props extends Record<string, any>,
  Exports extends Record<string, any>,
  Bindings extends string,
>(): import("svelte").Component<Props, Exports, Bindings>;
/** @internal */
declare function __rsvelte_export_isomorphic<
  Props extends Record<string, any>,
  Exports extends Record<string, any>,
  Bindings extends string,
>(): <Events extends Record<string, any>, Slots>(
  events: Events,
  slots: Slots,
) => __sveltets_2_IsomorphicComponent<Props, Events, Slots, Exports, Bindings>;
/** @internal */
declare function __rsvelte_export_isomorphic_slots<
  Props extends Record<string, any>,
  Exports extends Record<string, any>,
  Bindings extends string,
>(): <Events extends Record<string, any>, Slots>(
  events: Events,
  slots: Slots,
) => __sveltets_2_IsomorphicComponent<
  __sveltets_2_PropsWithChildren<Props, Slots>,
  Events,
  Slots,
  Exports,
  Bindings
>;
/** @internal */
declare function __rsvelte_element_event<K extends string>(event: K): Event;
/** @internal */
declare function __rsvelte_window_event<K extends string>(event: K): Event;
/** @internal */
declare function __rsvelte_body_event<K extends string>(event: K): Event;
/** @internal */
type __rsvelte_dispatcher_events<Dispatcher> = Record<string, CustomEvent<any>>;
/** @internal */
declare function __rsvelte_any_event<Events>(
  events: Events,
): Events & { [evt: string]: CustomEvent<any> };
/** @internal */
type __rsvelte_rendered<Rendered, Unrendered> = [Rendered] extends [void] ? Unrendered : Rendered;
/** @internal */
type __rsvelte_unrendered_component = import("svelte").Component<
  Record<string, any>,
  Record<string, any>,
  string
>;
/** @internal */
type __rsvelte_unrendered_generic = import("svelte").Component<any, any, any> & {
  __rsvelte_bindings?: any;
  __rsvelte_events?: any;
  __rsvelte_exports?: any;
  __rsvelte_slots?: any;
};
/** @internal */
type __rsvelte_unrendered_isomorphic = __sveltets_2_IsomorphicComponent<
  Record<string, any>,
  Record<string, any>,
  Record<string, any>,
  Record<string, any>,
  string
>;
/** @internal */
declare function __rsvelte_value<T>(): T;
/** @internal */
declare function __rsvelte_bind_this<C>(
  component: C,
): C extends { __rsvelte_instance: infer Instance } ? Instance : C;
/** @internal */
declare function __rsvelte_export_generic<
  Props extends Record<string, any>,
  Exports extends Record<string, any>,
  Bindings,
>(): <Events extends Record<string, any>, Slots>(
  events: Events,
  slots: Slots,
) => import("svelte").Component<Props, Exports, any> & {
  __rsvelte_bindings?: Bindings;
  __rsvelte_exports?: Exports;
  __rsvelte_events?: Events;
  __rsvelte_slots?: Slots;
};
/** @internal */
declare function __rsvelte_untyped_prop(): any;
/** @internal */
type __rsvelte_props_with_children<Props> =
  Props extends Record<string, never> ? any : Props & { children?: any };
/** @internal */
interface __rsvelte_check_options {}
/** @internal */
type __rsvelte_javascript_export<T> = __rsvelte_check_options extends { untypedJavaScript: true }
  ? any
  : T;
/** @internal */
declare function __rsvelte_get_set<T>(
  get: (() => T) | null | undefined,
  set: (value: T) => void,
): T;
/** @internal */
declare function __rsvelte_ensure_snippet(
  value: ReturnType<import("svelte").Snippet<any[]>> | undefined | null,
): any;
/** @internal */
declare function __sveltets_1_componentType(): any;
/** @internal */
declare function __sveltets_2_ensureType<T>(target: new (...args: any[]) => T, ...values: any[]): T;
/** @internal */
declare function __sveltets_2_ensureAction(actionReturn: any): any;
/** @internal */
declare function __sveltets_2_ensureAnimation(animationReturn: any): any;
/** @internal */
declare function __sveltets_2_ensureTransition(transitionReturn: any): any;
/** @internal */
declare function __sveltets_2_AnimationMove(): any;
/** @internal */
declare function __sveltets_2_unwrapArr<T>(
  iterable: ArrayLike<T> | Iterable<T> | null | undefined,
): T;
/** @internal */
declare function __sveltets_2_unwrapPromiseLike<T>(promise: PromiseLike<T> | T): Awaited<T>;
/** @internal */
declare function __sveltets_2_store_get<T>(store: { subscribe(run: (value: T) => void): any }): T;
/** @internal */
declare function __sveltets_2_store_get<T>(store: T): any;
/** @internal */
type __sveltets_2_CustomEvents<T = Record<string, any>> = {
  [K in keyof T]: T[K] extends CustomEvent<any> ? T[K] : CustomEvent<T[K]>;
};
/** @internal */
declare function __sveltets_2_toEventTypings<T>(events: T): T;
/** @internal */
declare const __sveltets_2_customEvent: CustomEvent<any>;
/** @internal */
declare function __sveltets_2_instanceOf<T>(type: new (...args: any[]) => T): T;
/** @internal */
declare function __sveltets_2_bubbleEventDef<T>(events: T, name: string): any;
/** @internal */
declare function __sveltets_2_unionType<T extends readonly any[]>(...types: T): T[number];
/** @internal */
declare function __sveltets_2_union<T extends readonly any[]>(...values: T): T[number];
/** @internal */
declare function __sveltets_2_cssProp(props: Record<string, any>): any;
/** @internal */
declare function __sveltets_2_empty(...values: any[]): any;
/** @internal */
declare function __sveltets_2_partial<T>(value?: T): Partial<T>;
/** @internal */
declare function __sveltets_createSlot(name: string, attrs: Record<string, any>): any;
/** @internal */
type __sveltets_Render<T = any> = {
  bindings?: string;
  events: Record<string, any>;
  exports?: T;
  props: Record<string, any>;
  slots: Record<string, any>;
};
