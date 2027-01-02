---
name: deduplicate-code-safe
description: >-
  Performs a thorough, read-only audit of the ttunlov codebase to find, locate,
  and identify duplicate or similar code that can be safely deduplicated into
  existing modules, internal `_internal/*` helpers, or module-local functions
  while strictly preserving all developer-facing features, CLI behavior, and
  public API contracts. Use when asked to safely deduplicate code without
  breaking public APIs. Do not use for single-bug hotfixes, routine feature
  additions, or formatting-only tasks.
---

# Safe Code Duplication Audit

Find, locate, and identify everywhere the requested scope contains duplicate or similar enough code that can be deduplicated by extracting it into an **existing module**, a **namespace-scoped `_internal/<topic>.ts` helper**, a **module-local helper**, or a **shared test helper** while **strictly preserving all developer-facing features, CLI behavior, and public API contracts**.

Treat all public `ttunlov:*` exports, signatures, options, error types, CLI flags/outputs, and Web/Svelte runtime semantics as **non-breaking invariants**.

## Mode, Non-Breaking Contract & Hard Boundaries

1. **Read-only survey mode by default.** Inspect, cross-check, verify, and report. Do not edit, create, format, or delete files unless the user explicitly approves specific numbered findings.
2. **Zero breaking changes to public surfaces.** Every safe finding must preserve 100% of observable developer-facing behavior:
   - **Public `ttunlov:*` APIs:** Existing exported names, TypeScript parameter/return signatures, option shapes, error classes, and edge-case semantics remain unchanged.
   - **CLI & Build UX:** Subcommands, flags, exit codes, emitted artifacts, and diagnostics remain unchanged.
   - **Security, Portability & Stripping Invariants:** Never weaken Blitz's sandbox invariants, link-time dead-code stripping, or browser portability of pure-TypeScript stdlib modules.
3. **Allowed extraction destinations (non-breaking):**
   - Reuse an **existing** `ttunlov:*` stdlib module or `cli/shared/*` utility where semantics match 100%.
   - Extract into a **namespace-scoped `_internal/<topic>.ts`** (for example `stdlib/<domain>/_internal/<topic>.ts` or `stdlib/test/_internal/<topic>.ts`) that is excluded from public API documentation.
   - Extract into a **module-local helper** when duplication occurs within a single file.
   - If you spot a compelling deduplication that would require a **new public module or breaking API change**, do **not** mix it into the safe findings—note it briefly in Section 3 under `Out-of-Scope Public / Breaking Candidates` for `/deduplicate-code`.

## Tooling Discipline

- Prefer built-in file-read tools and focused, single-purpose CLI binaries (`fd`, `rg`, `ast-grep`, `wc`) with explicit, auditable flags. Always invoke `ast-grep` by full name (never `sg`).
- Run **one clear job per command** without `&&`/`;` chains, inline scripts (`python -c`, `node -e`, `bash -c`, `bash -lc`), temporary scripts, heredocs, command substitutions (`$(...)` or backticks), or shell backgrounding/`sleep` loops.
- Exclude `vendor/`, `reference-materials/`, `patches/`, generated build outputs (`target/`, `dist/`, `.ttunlov/`), and ambient declaration files (`*.d.ts`) from duplication scans unless checking public contracts.
- Never report trivial 1–2 line idioms or guesses from filenames—read every cited implementation before listing it.

## Workflow

Work through all four phases in order.

### Phase 1 — Map Scope, Lock Public Surfaces & Inventory Shared Primitives

1. Enumerate all authored source files in the requested scope (`stdlib/`, `cli/`, `crates/`, etc.) and separate **implementation files** from **test files (`*.test.ts`)**.
2. Inventory existing shared modules already available in the repository (`stdlib/bytes/*`, `stdlib/encoding/*`, `stdlib/math/*`, `stdlib/text/*`, `stdlib/async/*`, `stdlib/shared/*`, `stdlib/platform/*`, `stdlib/*/_internal/*`, `cli/shared/*`, `cli/testing/*`) so you immediately recognize hand-rolled reimplementations of existing primitives.
3. Build a **Coverage Checklist** of every directory or subsystem in scope. Every partition marked `Checked` must have its implementation files actually inspected.

### Phase 2 — Deep Deduplication Audit (Non-Breaking Lenses)

Inspect every partition in scope through all four lenses, filtering out any change that alters public contracts:

#### Lens 1 — Reimplementations of Existing Stdlib or Shared Utilities

- Hand-rolled internal helpers that duplicate functions already exported by `ttunlov:*` modules or `cli/shared/*` with identical runtime and error semantics.
- Repeated internal boilerplate across `cli/commands/*.ts` or `cli/components/*.svelte` that can move into existing `cli/shared/*` modules without changing CLI behavior.

#### Lens 2 — Cross-File Duplicate & Near-Duplicate Internals

- Exact or structurally identical private functions repeated across 2+ sibling files (differing only by a parser callback, format name, error constructor, or predicate) that extract cleanly into `<namespace>/_internal/<topic>.ts`.
- Repeated private channel setup, validation guards, framing loops, or decoding envelopes across sibling modules.
- Repeated private type aliases across sibling files that can be shared internally without altering exported types.

#### Lens 3 — Intra-Module Duplication

- Substantive repeated blocks inside a single file (such as mirrored read/write validation, bounds checks, error-outcome builders, or duplicated branch bodies) that collapse cleanly into a module-local helper.

#### Lens 4 — Test Suite Duplication (`*.test.ts`)

- Copy-pasted test utilities (stream readers/collectors, deferred/delay helpers, binary/path locators, fixture builders) repeated across multiple `*.test.ts` files.
- Near-identical contract test suites repeated across sibling format or backend test files that can be parameterized into `stdlib/test/_internal/contracts.ts` while keeping format-specific edge cases local.
- Always keep test-only findings in a **separate section** from implementation findings.

### Phase 3 — Safety, Constraint & False-Duplicate Filter

Before including any safe finding, verify all six checks ("no proof of behavioral equivalence -> not a safe finding"):

1. **Exact coordinates:** Cite concrete file paths, line ranges, and symbol names for every duplicate site.
2. **Behavioral & error invariance:** Confirm inputs, outputs, edge cases (empty inputs, whitespace, invalid data, non-finite numbers), and thrown `Error` subclasses remain 100% identical after extraction.
3. **Spec-divergence check:** Reject merging lookalikes whose specs intentionally differ (for example, strict vs lenient error handling or different character sets) behind brittle flags.
4. **Browser portability & capability isolation:** Pure-TypeScript stdlib modules must never gain native host-bridge or `__ttunlov_*` global dependencies through extraction. Keep native bridge helpers lazy (`/* #__PURE__ */`) or isolated from pure browser-portable helpers.
5. **Boot order & circularity check:** For early `stdlib/web/*` boot shims, verify that importing a `ttunlov:*` module will not create a circular dependency or trigger eager top-level evaluation of an uninstalled global or host channel.
6. **Conventions check:** Never propose `index.ts` barrel files or top-level `_*.ts` private files (`_internal.ts`, `_helpers.ts`)—use `<namespace>/_internal/<topic>.ts` for shared internal helpers, and ensure any exported signatures in `_internal/*` avoid leaking internal-only ambient types (so `isolatedDeclarations` and `exactOptionalPropertyTypes` pass cleanly).

### Phase 4 — Report Structure

Present one structured, sequentially numbered report so the user can approve, reject, or discuss safe items individually:

1. **Safe Implementation Findings** — Ranked from highest to lowest net impact (`1`, `2`, `3`, ...), each with:
   - **Title:** concise name of the duplication
   - **Locations:** exact `path:line-line` ranges and symbol names
   - **Duplication summary:** what is duplicated internally
   - **Proposed target:** exact existing module/function, `<namespace>/_internal/<topic>.ts`, or module-local helper
   - **Public contract invariance:** brief confirmation that exported signatures, outputs, error types, and capability/boot boundaries remain 100% unchanged
   - **Estimated net LOC saved**
2. **Test Suite Findings (`*.test.ts`)** — Numbered separately (`T1`, `T2`, `T3`, ...) with the same fields.
3. **Excluded Lookalikes & Out-of-Scope Public / Breaking Candidates** — Brief list of near-duplicates intentionally left separate (spec divergence, circular boot dependency, tree-shaking isolation) plus any high-value consolidations noticed that would require a new public module or breaking API change via `/deduplicate-code`.

Stop after delivering the report and wait for the user to approve which safe items to execute.

### Post-Execution Summary (When Approved Findings Are Executed)

Before editing any files for approved findings, record exact baseline line counts (`wc -l`) for all target files. After implementing, registering any new `_internal/*` modules in the compiler, formatting, linting, rebuilding, and running the affected test suites, always end your final response with a **Net Lines Added, Removed, and Changed Breakdown** table reporting:

- Per modified, created, and deleted file: **lines added (`+`)**, **lines removed (`-`)**, **lines changed**, and **net line delta** (for example `+42 / -118 / ~19 changed (net -76 lines)`).
- Category subtotals for modified implementation files, modified test files, and newly created `_internal/*` modules.
- The overall **grand total** lines added, removed, changed, and net delta across all touched files.
- Use `git diff --numstat` (or `git diff --shortstat`) when files are tracked, or exact before/after `wc -l` counts when files are untracked.
