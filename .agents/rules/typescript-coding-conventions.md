---
trigger: glob
globs: "**/*.ts, **/*.tsx, **/*.mts, **/*.cts, **/*.js, **/*.jsx, **/*.mjs, **/*.cjs, **/*.svelte"
description: >-
  Enforces TypeScript, JavaScript, Svelte, and Markdown code-sample conventions
  for filenames, signatures, naming, imports, immutability, ordering, and JSDoc.
---

# TypeScript Coding Conventions

Follow these conventions across `.ts`/`.tsx`/`.mts`/`.cts`/`.d.ts`, `.js`/`.jsx`/`.mjs`/`.cjs`, `.svelte`/`.svelte.ts`/`.svelte.js`, and fenced `ts`/`tsx`/`js`/`jsx`/`svelte` Markdown blocks.

## Rules

- **Filenames & modules:**
  - Author new modules in `.ts` (not `.js`, unless a tool requires `.js`). Use `snake_case` for `.ts`/`.svelte.ts`/`.js` (`file_server.ts`), `PascalCase.svelte` for Svelte components (`CounterPanel.svelte`).
  - Never create `index.ts`/`index.js` barrel files; use descriptive names (or `mod.ts`).
  - Prefix directory-private helper directories with `_` (`_internal/*.ts`, `_<module>/*.ts`); never place top-level `_*.ts` private files in a domain root or import them outside their directory. In `stdlib/`, tag them with `@module` and `@internal`.
  - Always include explicit file extensions on relative imports (`./double_worker.ts`, `./Counter.svelte`). Never introduce circular imports.
  - Prefer reusing existing `ttunlov:*` stdlib APIs and helpers over re-implementing local guards/utilities or falling back to ambient Web/JS equivalents, unless code must stay isomorphic without a stdlib dependency.
- **Functions & signatures:**
  - Use `function` declarations for top-level functions (`export function parseHeader(...)`), never `export const fn = (...) => ...`. Reserve arrow functions for inline callbacks, closures, and option callbacks.
  - Limit user-defined functions to **<= 2 required positional parameters** plus at most **1 trailing `options?: ...` object**.
  - Export every interface/type referenced by exported signatures. Write explicit parameter and return types on exported functions, public methods/accessors, and non-trivial exported constants for strict `tsrs` (`isolatedDeclarations: true`, `exactOptionalPropertyTypes: true`).
- **Naming, acronyms & discriminants:**
  - `camelCase` for functions/methods/props/params/locals; `PascalCase` for classes/interfaces/types; `UPPER_SNAKE_CASE` for module constants and `as const` tables.
  - Capitalize standard acronyms when capitalized (`HTTPServer`, `TCPConnection`, `TLSClientOptions`, `QUICServer`, `CBORTag`, `RGBColor`, `RGBAColor`, `baseURL`, `parseJSON`, `HTMLDocument`, `UI*`, `IO*`, `RPC*`, `DOM*`, `CSS*`, `ANSI*`); preserve fixed external/Web/ECMAScript/Svelte names (`JsonWebKey`, `XMLHttpRequest`, `*Id`) and portmanteaus/brands (`MsgPack`, `WebSocket`, `WebTransport`, `WebRTC`, `FileSystem`). Keep acronyms lowercase in all-lowercase positions (`jsx: "jsx"`, `toml: "toml"`, `apk: "apk"`).
  - Use `type` (never `kind`) for discriminants in application code (preserve Web IDL `.kind` and stdlib conventions).
- **Imports & exports:**
  - Group imports in up to 3 blank-line-separated groups: (1) external/bare packages, (2) `"ttunlov:*"` stdlib, (3) relative/project-root imports. Within each group, place `import type` above runtime `import` and sort alphabetically.
  - Never mix inline `type` specifiers in runtime imports (`import { a, type B }` is forbidden). Prefer named exports over `export default`.
- **Classes, types, immutability & member ordering:**
  - Prefer plain state interfaces + module-level or factory functions over `class` declarations in first-party TS (especially `stdlib/`). Reserve `class` strictly for `Error` subclasses (and spec-mandated Web IDL classes in `stdlib/web/*`).
  - Default to `readonly` and `const` (mutability is opt-in): mark interface/type properties and interface methods (`readonly method: (...) => ...`) `readonly`, use `readonly T[]`/`Readonly<Record<K, V>>`/`Readonly<Uint8Array>`/`ReadonlyMap`/`ReadonlySet` for non-mutating parameters, mark unchanged class fields `readonly`, and default locals to `const`. Reserve mutable parameter types (`T[]`, `Record<K, V>`, `Uint8Array` output buffers) strictly for documented in-place mutators. Never contort callback/generic rest-parameter types (`(...args: readonly never[])`) or invent redundant wrapper aliases (`DeepReadonly`, `ReadonlyUint8Array`) just to satisfy a lint rule. (Web/ECMAScript defs follow upstream specs.)
  - Sort members of every `type` literal, `interface`, and `class` by **kind -> visibility -> alphabetical**:
    1. Kind: `static` fields -> instance fields (index signatures last) -> `constructor` -> methods/functions (`get foo`/`set foo` adjacent sorted by `foo`; overloads adjacent in overload order).
    2. Visibility: `private`/`#private` -> `protected` -> `public`.
    3. Alphabetical: case-insensitive `a`–`z` (ignoring `#`; `[Symbol.*]` placed after named members, sorted by symbol name).
    - Move dependent class-field initialization into `constructor` so field initializers never read uninitialized fields.
  - Use `#private` fields/methods instead of TS `private`. Avoid `Proxy` unless required.
  - Never use TS `enum`, `namespace`, or constructor parameter properties. Model constant sets with plain `as const` objects + indexed union types—never wrap in `Object.freeze(...)`.
  - Never use `async function*` in AOT-compiled TS where unsupported by `shermes` unless lowered by OXC; return a manual `AsyncIterableIterator<T>` (`next()`, optional `return()`, `[Symbol.asyncIterator]()`) when needed.
- **Errors, JSDoc & hygiene:**
  - Throw `Error` subclasses or `DOMException` (never raw strings/objects) with **sentence-case messages and no trailing period** (`"Port number must be between 1 and 65535"`).
  - Document exported symbols with Markdown JSDoc (no raw HTML), `@param` without `{type}` annotations, unindented fenced examples, and owned `TODO(owner): ...` comments.
  - Never add lint, type, or formatting suppression directives (`// oxlint-disable*`, `// eslint-disable*`, `// oxfmt-ignore`, `// prettier-ignore`, `@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`) without explicit user approval; fix the underlying code instead.
  - Pair functional modules with sibling `*.test.ts` (`ttunlov:test/runner`, `ttunlov:test/asserts`, `ttunlov:test/expect`). Never add unprompted `tsconfig.json`, `deno.json`, or `.prettierrc`.

## Verification

- `just check-typescript` or `ttunlov check <code-paths...>` (must exit `0`).
- `just check-format-typescript` or `ttunlov format <all-modified-paths...>` (run `ttunlov format --write` after edits).
