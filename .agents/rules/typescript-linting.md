---
trigger: glob
globs: "**/*.ts, **/*.tsx, **/*.mts, **/*.cts, **/*.js, **/*.jsx, **/*.mjs, **/*.cjs, **/*.svelte"
description: >-
  Enforces ttunlov check (oxc_linter correctness, suspicious, perf, pedantic,
  tsrs type-checking, and tsrs_lint type-aware rules) across TypeScript,
  JavaScript, JSX/TSX, Svelte scripts, and Markdown snippets.
---

# TypeScript Linting

Write TypeScript, JavaScript, JSX/TSX, Svelte `<script>` blocks, and fenced `ts`/`tsx`/`js`/`jsx` Markdown snippets to pass `ttunlov check` (single-pass `oxc_linter` `correctness`, `suspicious`, `perf`, `pedantic`, plus selected non-contradictory `restriction` rules including `no-var`, `typescript/no-explicit-any`, and `typescript/no-non-null-assertion`, together with `tsrs` strict type-checking and `tsrs_lint` type-aware rules across `eslint`, `typescript`, `unicorn`, `oxc`, `promise`; excluding `style`, blanket `restriction`, and `nursery`) on the first pass.

## Rules

- **Declarations & scope:**
  - Never use `var`; default to `const`, use `let` only when reassigned. Never reassign `const` or redeclare in the same scope.
  - Remove all unused imports, types, variables, functions, params, and labels. Prefix intentionally unused positional callback params with `_`. No empty destructuring (`const {} = x`).
  - Wrap lexical decls (`const`/`let`/`function`/`class`) inside `switch` `case`/`default` in `{ ... }` blocks. Declare `function` statements at module/function root, not nested blocks. Never `delete` plain variables or shadow `undefined`/`NaN`/`Infinity`/`arguments`/`eval`.
- **Types, directives & ESM:**
  - Never use `: any`, `as any`, non-null assertions (`value!`, `typescript/no-non-null-assertion`), boxed/broad types (`String`, `Number`, `Boolean`, `Symbol`, `BigInt`, `Object`, `Function`, `{}`), `const enum` (`oxc/no-const-enum`), or CommonJS `require()` (`typescript/no-require-imports`); use `unknown`, primitives, `(...args) => Ret`, `object`, or `Record<string, unknown>`.
  - Prefer `as const` over redundant literal assertions (`"ok" as const`). Keep overload signatures adjacent. No empty interfaces/enums, no `new()` on classes or `constructor()` on interfaces, no `namespace`/`module` blocks (except `declare namespace` in ambient typings).
  - Narrow `unknown`, `JSON.parse()`, and dynamic values with runtime guards (`isPlainRecord`, `typeof`, `instanceof`, `Array.isArray`, `Reflect.get`/`Reflect.apply`) instead of `as` casts (`typescript/no-unsafe-type-assertion`). Always pair `typeof x === "object"` with `x !== null`, and never guard dynamic `Proxy` property reads with `!(key in proxy)` when the proxy lacks a `has` trap. For intentional ECMA-262 `ToString` / WebIDL `USVString` coercion in `stdlib/`, reuse `coerceToString` rather than `Object.prototype.toString.call`.
  - Keep `ALLOWED_READONLY_PARAMETER_TYPES` in `crates/ttunlov_toolchain_bridge/src/linting.rs` restricted strictly to spec-standard Web API and ECMAScript built-in types—never add first-party `ttunlov` types.
  - Never use `@ts-ignore` or `@ts-nocheck`; never add `@ts-expect-error` without explicit user approval (and when approved, include an inline reason).
  - Require explicit file extensions on relative imports (`./worker.ts`), use `with { type: "json" }` (never `assert`), never reassign imports, and pin explicit versions on external package specifiers.
- **Async, generators & classes:**
  - Omit `async` without `await` (`require-await`); never `await` in non-`async` functions; never pass `async` executors to `new Promise(...)`; ensure `function*` contains `yield`.
  - Always return/throw in `.then()` (`promise/always-return`); avoid `await` in loops when concurrent execution applies (`no-await-in-loop`).
  - Call `super(...)` before `this`/`super` in derived constructors; never call `super()` without `extends`; never alias `this`; no duplicate params/members; never reassign class/function bindings; `get` must return on all non-throwing paths, `set` must not return.
- **Control flow & operators:**
  - Always use `===`/`!==` (`eqeqeq`). Collapse lonely `if` in `else` (`unicorn/no-lonely-if`).
  - Ensure `for` counters progress; no assignments in conditions; no constant conditions (except `while (true)` with exit); no duplicate `else if`/`case`; terminate non-empty `case` with `break`/`return`/`throw`/`continue`; no empty `{}` blocks (comment ignored `catch`); no unreachable code; no jumps in `finally`; never reassign `catch` bindings.
  - Use `Number.isNaN(v)` and `Object.is(v, -0)`. Compare `typeof` only against valid type strings. Parenthesize negated relational checks (`!(k in obj)`, `!(e instanceof Error)`). Omit redundant `Boolean()`/`!!`, stacked `!`, and self-assignments.
- **Built-ins, globals, regex & idioms:**
  - Never reference ambient `window` or `window.*` (use `globalThis` or direct globals), overwrite read-only globals, or use deprecated APIs.
  - Use `Object.hasOwn(obj, key)` instead of `obj.hasOwnProperty(key)`. Use `[]` over `new Array(...)` (except `new Array<T>(len)`), `Symbol(...)` without `new`, no calling `Math`/`JSON`/`Reflect`/`Atomics`/`Intl`, no duplicate object keys, no legacy `0755` octals (use `0o755`), no irregular whitespace/`debugger`/`with`.
  - Valid regexes only; no empty `[]`, raw `\x00`–`\x1f`, or repeated spaces (`/a {3}b/`).
  - Prefer `Node#append()`/`Element#remove()`, `addEventListener()`, `codePointAt()` (except hot ASCII byte loops where `charCodeAt` is deliberate), `.at(-1)`, `Number(x)` over `+x`, and omit redundant `undefined` args. Pass `{ cause: error }` when rethrowing (`preserve-caught-error`).
  - Avoid dangling underscores (`no-underscore-dangle`; use `#private` or `$ttunlov_*` for closure-local boot bindings and `Reflect.get`/`Reflect.set` for JSI `__*` properties), hoist pure helpers to module scope (`unicorn/consistent-function-scoping`), keep functions within 100 non-blank/non-comment lines (`max-lines-per-function`), and keep files within 600 non-blank/non-comment lines (`max-lines`). (`max-classes-per-file`, `no-negated-condition`, and `no-inline-comments` are disabled.)
- **JSX / TSX:**
  - Stable `key` on mapped elements; explicit `type` on `<button>`; shorthand booleans (`required`); no `{...}` on string attrs; no duplicate props or multiple spreads; no single-child non-keyed `<>...</>`; children between tags (never `children={...}` or on void elements); `{/* ... */}` comments; escape `>`, `}`, `"`, `'` in text.
- **Suppressions & config:**
  - Never add lint or formatting suppression directives (`// oxlint-disable*`, `// eslint-disable*`, `// oxfmt-ignore`, `// prettier-ignore`) without explicit user approval; fix the underlying code instead. When explicitly approved, scope exceptions to one line with `// oxlint-disable-next-line <rule> -- <reason>` and delete when stale.
  - Never create `.oxlintrc.json`, `deno.json`, or `tsconfig.json` unless explicitly requested.

## Verification

- Check (syntax lint + type-aware lint + type-checking): `just check-typescript` or `ttunlov check <paths...>` (must exit `0`).
- Format: `just check-format-typescript` or `ttunlov format <paths...>` (run `ttunlov format --write <paths...>` after fixes).
