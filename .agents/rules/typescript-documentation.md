---
trigger: glob
globs: "**/*.ts, **/*.d.ts, **/*.svelte"
description: >-
  Enforces TSDoc prose voice, tag structure, @supports discipline, @internal
  tagging, @throws hygiene, and @example style across TS stdlib and Svelte.
---

# TypeScript Documentation Conventions

Write concise TSDoc comments consumable by `ttunlov api-reference` across all public modules, functions, interfaces, types, constants, and error classes.

## Rules

- **Prose voice & end-developer perspective:**
  - Write strictly from the end-developer's perspective: describe what the API does, how to use it, and its observable contracts and edge cases.
  - Keep prose concise, direct, and natural across all modules (complete sentences, not telegraphic fragments and not verbose or promotional filler).
  - Never expose implementation details in public TSDoc: no language/runtime notes (`"Pure-TypeScript"`, `"Pure TypeScript"`, `"Static Hermes"`, `"JSI"`), no backing crate/library comparisons (`rand_chacha`, `RustCrypto`, `oxc`, etc.), and no internal bridge/helper/file names (`host RPC`, `_internal.ts`, `hermes_bridge`).
  - Never use semicolons (`;`) or em-dashes (`—`) in TSDoc prose; use periods, commas, colons, or parentheses.
  - Never reference milestones, architecture ADRs, standards, RFCs, proposals, or working groups (`TC39`, `WHATWG`, `W3C`, `IETF`, `RFC ...`, `ECMA-...`, `Web IDL`, `POSIX`, `BCP 47`) in TypeScript docstrings or comments.
- **Module headers & docblock placement:**
  - Put one module-level `/** ... */` block at the top of each module (or above each `declare module`) starting with the backticked module specifier (or `globalThis/<stem>` for ambient `.d.ts`) + colon + one-sentence summary (`/** \`ttunlov:serialize/toml\`: Parses and serializes TOML documents. */`). Include `@module` on export-first pure re-export facades so `ttunlov_api_reference` treats it as the module header (not the first `export` statement) and resolves canonical `ttunlov:<ns>/<mod>` specifiers. Never put `@supports` on module comments.
  - Attach every public symbol's `/** ... */` docblock directly above its `export` declaration (never above a preceding unexported helper or internal type, which detaches the docblock and hides it from `ttunlov api-reference`).
- **Structured tags:**
  - `@param name Description.` for every parameter on exported functions and interface methods.
  - `@returns` for every non-`void` function/method.
  - `@throws \`ErrorClass\` Condition.` for every sync throw or async rejection, **sorted alphabetically** by error class name. Never repeat `@throws` conditions in summary prose.
  - `@default \`value\`` for optional interface properties; `@deprecated` with a brief migration note.
- **`@supports` platform discipline:**
  - Format as space-delimited lowercase tokens with `native` always first, followed by OS tokens in **alphabetical order** (`@supports native`, `@supports native linux macos windows`).
  - Tag every native-interacting exported runtime construct in non-Web / non-JS `ttunlov:*` modules with `@supports native`.
  - Omit `@supports` when universally supported without native runtime interaction (`android`, `ios`, `linux`, `macos`, `windows`), including standard JS, Web (`globalThis/*`), and `svelte/*`.
  - Apply `@supports` **only** to actionable runtime constructs (functions, runtime classes, methods, platform-specific options/properties)—never on module comments, `type`, `interface`, `as const` enums, or `Error` subclasses.
  - Never list supported/unsupported OS names in prose; use `@supports` + `@throws \`UnsupportedPlatformError\``.
- **`@internal` tagging discipline:**
  - Tag every internal-only `stdlib/` module (`_internal.ts`, `_digests/*.ts`, etc.) with `@module` and `@internal` in its top-level doc comment.
  - Tag internal-only exports inside public modules (e.g., `__attachChannelPort`) with `@internal`.
  - `ttunlov_api_reference` (`ttunlov:toolchain/symbols`) preserves `@internal` metadata (`isInternal: true`) for downstream tools; `ttunlov api-reference` filters `@internal` modules and symbols out of generated docs.
  - Never write literal `` `@internal` `` in public symbol JSDoc prose where `isolatedDeclarations` tooling could misinterpret it as a tag.
- **`@example` coverage & code style:**
  - Include a concise, self-contained `@example` on every exported public function, class, constant, and primary options/config interface or type, importing from canonical `ttunlov:<ns>/<mod>` specifiers.
  - Wrap examples in fenced ` ```ts ` blocks. Use object method shorthand (`async onConnection(connection) { ... }`), never arrow-function properties.
  - Demonstrate `using` / `await using` for `Disposable` / `AsyncDisposable` handles, and match all-caps acronym casing (`HTTPServer`, `CBORTag`, `JSONCReviver`, `RGBColor`, `allowRawHTML`, `baseURL`).
  - Never include raw `*/` inside `/** ... */` comments (for example, glob strings like `**/*.ts` inside `@example` blocks); use patterns without `*/` (such as `*.ts` or `fixtures/skip.test.ts`) so the JSDoc block is not terminated early.

## Verification

- Run `just generate-api-reference`, `just typecheck-typescript`, and `just lint-typescript` to verify extraction, HTML rendering in `dist/api-reference`, types, and syntax.
- Confirm zero `;`, `—`, implementation-detail leaks (`Pure-TypeScript`, backing crate/runtime names), detached docblocks, redundant all-platform `@supports`, or `@supports` on pure types/enums/errors.
