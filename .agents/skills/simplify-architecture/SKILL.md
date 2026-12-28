---
name: simplify-architecture
description: >-
  Performs a thorough, read-only audit of the ttunlov Rust, C++/JSI,
  TypeScript, Svelte 5, and Blitz UI codebase to find opportunities to
  simplify, streamline, refactor, rewrite, or rearchitect code—even when
  existing behavior is broken or should change. Use when asked to audit,
  simplify, clean up, streamline, reduce complexity, or redesign the codebase or
  a subsystem. Do not use for single-bug hotfixes, routine feature additions, or
  formatting-only tasks.
---

# Simplify & Rearchitect Audit

Find everywhere the requested scope carries unnecessary complexity, duplication, dead weight, broken assumptions, or tangled architecture—and propose simpler replacements through **rearchitecturing**, **rewriting**, **refactoring**, or **deletion**.

Do **not** treat existing behavior as sacred. When an abstraction, code path, compatibility shim, or test exists to preserve broken, accidental, or self-inflicted behavior, call it out directly and propose fixing the root design instead of working around it.

## Mode & Authority

1. **Read-only survey mode by default.** Inspect, trace, run read-only checks, verify, and report. Do not edit, format, delete, or generate source files, and do not mutate lockfiles (`Cargo.lock`) unless the user explicitly instructs you to execute specific findings.
2. **Surface breaking changes plainly.** Proposing a rewrite or rearchitecture that alters or removes existing behavior is encouraged whenever it meaningfully cuts system complexity—always state clearly what changes, breaks, or needs migration.
3. **Highlight hard boundaries.** Explicitly flag any proposal that affects Blitz's zero-script / `blob:`-only UI sandbox, zero-GTK Linux linkage, `ttunlov_app_config_t` C ABI invariants, `VFSAR` binary layout, persistent user data formats (`localStorage`, `CacheStorage`), or documented public `ttunlov:*` / CLI / Web API contracts.

## Tooling Discipline

- Prefer built-in file-read tools and focused, single-purpose CLI binaries (`fd`, `rg`, `ast-grep`, `jq`, `yq`, `nm`, `readelf`, `ldd`, `head`, `tail`, `wc`, `sort`, `uniq`) with explicit, auditable flags. Always invoke `ast-grep` by full name (never `sg`, which maps to `/usr/bin/sg` on Linux).
- Run **one clear job per command** without `&&`/`;` chains, inline scripts (`python -c`, `node -e`, `bash -c`, `bash -lc`), temporary `.sh`/`.py`/`.ts` scripts, heredocs, command substitutions (`$(...)` or backticks), process substitutions, or shell backgrounding/`sleep` loops.
- Never auto-install missing tools or packages. If an optional CLI tool is absent, fall back to built-in file tools or standard coreutils and note the gap.
- Treat compiler, linter, and text-search hits as **leads, not proof**. Confirm real callers across `crates/ttunlov_*`, C++ `native/hermes-bridge`, macros, `build.rs`, `app_config.c` initializers, and `stdlib/` TS/Svelte/CSS consumers before reporting anything as dead or redundant.

## Workflow

Work through all five phases in order. Do not stop after finding a handful of easy local cleanups.

### Phase 1 — Map the System, Partition Coverage & Gate Scope

1. Read governing architectural docs ([spec.md](file:///var/mnt/STUFFS/Workspace/ttunlov/spec.md), `docs/architecture/`, `docs/milestones/`), root and crate `Cargo.toml` manifests, `rust-toolchain.toml`, `build.rs` files, `native/hermes-bridge/` build configs, and sample `ttunlov.toml` / `importmap.json` schemas.
2. Separate **authored source** (`crates/ttunlov_*`, `native/hermes-bridge/src`, `stdlib/`, `toolchain/*.sh`, `templates/*.sh`) from **generated, vendored, prebuilt, and build-output files** (`target/`, `native/hermes-bridge/.build/`, `native/hermes-bridge/dist/`, `toolchain/.src/`, `toolchain/dist/`, `templates/<platform>/`, `.ttunlov/`, and cloned reference repos). Never propose hand-editing generated artifacts—audit the generator, schema, or build script that produces them.
3. Map end-to-end flow across the `ttunlov` stack:
   - **CLI & AOT Pipeline (`crates/ttunlov_cli`, `crates/ttunlov_svelte_compiler`):** `ttunlov.toml` / `importmap.json` validation, `svelte2tsx` + `tsrs`, `svelte/compiler`, `rolldown` + `oxc_transformer`, OXC free-global tracking, `shermes`, `app_config.c`, bundled Clang/`lld`, `--embed-directory` `VFSAR`, and target packagers.
   - **Host Runtime & JSI Bridge (`crates/ttunlov_host_runtime`, `native/hermes-bridge`):** `ttunlov_app_config_t`, main-thread headless `tokio` vs `winit` GUI dispatch, `HermesRuntime` affinity, `__boot(__native, entryId)`, zero-copy `ArrayBuffer` / `HostObject` bridging, active-handle refcounting, and source-map stack rewriting.
   - **Native Capability Crates (`crates/ttunlov_{js,web,net,io,runtime,ui}_*`):** Domain-scoped crates, `lld` `--gc-sections` / `-dead_strip` registration, and platform-abstraction traits vs Linux `x86-64` (and Phase 8) OS backends.
   - **Embedded Standard Library & UI (`stdlib/`, `stdlib/svelte/*`):** `ttunlov:*` TS wrappers, pure-TS `ttunlov:shared/assets` and `ttunlov:app/svelte`, Web/ECMAScript shims, multi-window Svelte `mount()` scoping, and Blitz `stylo`/`taffy`/`parley`/`vello` HTML/CSS layers.
4. Build a **Coverage Checklist** listing every crate, native bridge, script, and `stdlib/` partition in scope.
5. **Scope & Depth Gate:** Every partition marked `Checked` must have its key entrypoints, types, and cross-boundary contracts actually read—no drive-by guessing from filenames. If the full repo is too large to inspect thoroughly in a single context window without skimming:
   - If the user named a subsystem, audit that subsystem and its direct Rust/C++/TS boundaries completely.
   - If the user asked for the whole repo and it exceeds deep single-pass capacity, audit Wave 1 (highest-traffic core + Rust<->JSI<->`stdlib/` boundary) thoroughly now, mark remaining partitions `Pending (Wave 2..N)` in the Coverage Table, and state the exact wave breakdown rather than faking full coverage.

### Phase 2 — Read-Only Mechanical Discovery

Run whichever checks below exist in the workspace as **separate single-command invocations** (always in read-only / `--locked` mode):

- **Rust workspace checks:**
  - `cargo check --workspace --all-targets --locked`
  - `cargo clippy --workspace --all-targets --all-features --locked -- -W clippy::pedantic -D warnings`
  - `cargo fmt --all -- --check`
  - `cargo tree --workspace --duplicates --locked` to spot duplicate crate versions, overlapping dependencies (for example, two HTTP, TLS, serialization, async, or regex stacks), and heavy feature trees.
  - Keep Cargo lint nuances in mind: `[dev-dependencies]` are not checked by Cargo's unused-dependency lint; single-target flags like `--bin` or `-p` skip other dependency tables; and crates kept solely for feature activation or `app_config.c` registration can look unused at first glance. Manually inspect `[dev-dependencies]`, `[features]`, and `ttunlov_register_*` symbols (`nm -g --defined-only`, `readelf -Ws --wide`, `ldd`).
  - For binary crates (`src/main.rs` / `src/bin/*`), spot-check unused `pub` items via `--bins` only—never pair binary-only dead-code lints with `--all-targets` on library crates.
- **TypeScript, Svelte & formatting checks:**
  - `deno lint --rules-tags=recommended` (when Deno lints `stdlib/` or TS fixtures)
  - `oxfmt --check` on target TypeScript, Svelte, CSS, HTML, JSON, TOML, and Markdown paths (without `--write` or mutating files)
- **Targeted code scans (`fd`, `rg`, `ast-grep`):**
  - Debt markers: `TODO`, `FIXME`, `HACK`, `WORKAROUND`, `TEMP`, `LEGACY`, `DEPRECATED`, `compat`, `shim`, `polyfill`
  - Lint/type/safety escape hatches: `#[allow(`, `#[expect(`, `unsafe`, `@ts-ignore`, `@ts-expect-error`, `deno-lint-ignore`, `!important`
  - Structural hotspots: oversized files/functions, repeated error or config definitions, pass-through wrapper modules, and forbidden barrel files (`index.ts` / `mod.ts`)

### Phase 3 — Deep Partition-by-Partition Audit

Inspect every active partition in your Coverage Checklist through all five lenses:

#### Lens 1 — Architecture, Boundaries & Concept Count

- **Crate sprawl vs justified `lld` stripping:** Distinguish domain crates that genuinely isolate heavy link-time dependencies (`ICU4X`, `temporal_rs`, `quinn`/`h3`, `str0m`, Blitz/`wgpu`) from micro-crates that split tightly coupled code across false boundaries, forcing extra trait glue, orphan-rule newtypes, conversions, or slow builds.
- **Pass-through indirection:** Wrapper structs, traits, interfaces, or adapters that forward calls without enforcing invariants, isolating OS backends, or hiding real complexity.
- **Premature generics and registries:** Traits/interfaces with only one real implementation (outside explicit Phase 8 OS-backend traits), type parameters that never vary, builder types where a plain struct + `Default` works, or dynamic plugin registries holding a fixed compile-time list.
- **Parallel subsystems:** Multiple ways of doing config loading, path/URL resolution, caching, logging/diagnostics, task spawning, or bundling across `crates/ttunlov_cli`, `ttunlov_host_runtime`, and `stdlib/`.
- **Duplicated state:** The same truth stored in multiple structs, maps, caches, or across Rust, C++ JSI, and TypeScript with manual invalidation or sync code.

#### Lens 2 — Rust Toolchain, Host Runtime, C++ JSI & Build Internals

- **Ownership and concurrency:** Reflexive `Arc<Mutex<...>>`, `Arc<RwLock<...>>`, `Rc<RefCell<...>>`, or `.clone()` chains replaceable by single ownership, borrowing, arenas, or clear actor/MPSC channel boundaries; locks held across `.await`; background `tokio` tasks without structured cancellation or active-handle cleanup; unbounded channels or caches.
- **Error model and panics:** Tangled or redundant error enums across internal crates, stringly typed errors at boundaries that need typed `Error` subclasses or `DOMException` mapping, swallowed errors, and `.unwrap()` / `.expect()` masking broken state invariants.
- **Unsafe, FFI, and JSI C++ glue:** `unsafe` blocks, `cxx` / `extern "C"` boundaries, and `native/hermes-bridge` JSI calls wider than necessary, violating single-thread `HermesRuntime` affinity, missing clear safety invariants, or replaceable with safe Rust primitives.
- **Macros, `build.rs`, and Cargo features:** Custom proc-macros or `build.rs` codegen doing work that plain functions, traits, static tables, or small `macro_rules!` blocks handle more transparently; build scripts scraping Cargo's internal `target/` layout instead of Cargo JSON messages; combinatorial Cargo feature flags that nobody tests or needs.
- **Dependency weight:** Crates pulled in for one trivial helper, `"full"` feature flags enabled when two features suffice, or overlapping crates solving the same problem.

#### Lens 3 — Rust <-> Static Hermes JSI & `stdlib/` Boundary

- **Split source of truth:** Types, `__native` host bindings, `ttunlov_app_config_t` initializers, CLI flags, error names, or `stdlib/` `.d.ts` contracts hand-maintained separately in Rust, C, and TypeScript.
- **Host binding bloat:** Chatty fine-grained JSI `HostFunction` calls, redundant JSON/string/byte conversions across the boundary instead of zero-copy `jsi::ArrayBuffer` borrowing, ad-hoc handle tables, or duplicated sync + async variants where one clean primitive suffices.
- **Bootstrap, worker entries, and module loading:** Logic split awkwardly between `crates/ttunlov_host_runtime`, `__boot(__native, entryId)`, and `stdlib/`; duplicated browser-ESM / `importmap.json` / static `new URL(..., import.meta.url)` resolution rules across `tsrs`, `crates/ttunlov_cli`, and `rolldown`.
- **Scattered security/capability checks:** Path-traversal (`..`), `blob:`-only Blitz loader, or platform-support (`UnsupportedPlatformError`) checks sprinkled ad-hoc inside individual wrappers instead of enforced consistently at one clear boundary.
- **Dead boundary surface:** Registered `__native` functions, `ttunlov_register_*` initializers, globals, or config fields with zero live callers.

#### Lens 4 — Svelte 5, Blitz GPU UI & CSS/HTML Layer

- **Divergent `compile` / `run` / `bundle` paths:** Separate bundling, source-map chaining, or `.svelte` handling paths that duplicate logic or drift in behavior.
- **Svelte & `stdlib/` bloat:** Unnecessary wrapper classes around standard Web/Fetch/Streams/URL APIs, redundant shims for features Static Hermes or Rust crates already provide, `index.ts`/`mod.ts` barrel files hurting tree-shaking, or fragile multi-window `mount()` root tracking.
- **CSS and HTML architecture for Blitz:** High-specificity selector chains, `!important` overrides, duplicate design tokens, unused component rules, legacy browser `@supports` fallbacks, or CSS/HTML features unsupported by Blitz (`subgrid`, `@container`, `<script>`, Shadow DOM) instead of clean native CSS (`@layer`, `:where()`, `:is()`, custom properties) and Light DOM markup.

#### Lens 5 — Broken Behavior, Workarounds & Test Debt

- **Broken behavior preserved out of habit:** Code paths, flags, retries, locks, or fallbacks built to mask a deeper bug, race condition, lifecycle flaw, or misdesigned API instead of fixing the root cause.
- **Stalled migrations:** V1 and V2 architectures living side-by-side indefinitely with translation shims between them.
- **Tests locking in bad design:** Tests that assert broken behavior, brittle internal call counts, or private implementation details and block simplification.
- **Complexity displacement filter:** Reject any idea that merely pushes complexity from Rust into C++ or TypeScript (or vice versa) without reducing total states, concepts, failure modes, or maintenance cost.

### Phase 4 — Verification & Evidence Filter

Before including any finding, verify all four points ("no evidence, no finding"):

1. **Exact coordinates:** Cite concrete file paths and line ranges (`crates/foo/src/bar.rs:84-142`, `stdlib/shared/assets.ts:30-95`).
2. **Traced consumers:** List the callers, trait impls, `app_config.c` / `__native` registrations, TS/Svelte imports, config files, and tests you checked—including non-obvious dynamic references (`serde` rename/tag strings, macro expansions, JSI property names, CLI subcommand dispatch, HTML/CSS class hooks).
3. **Net reduction test:** State concretely which **concepts, types, layers, states, dependencies, or invariants** disappear in the target design—not just cosmetic line-count trimming.
4. **Honest uncertainty:** If dynamic/external consumers or skipped targets prevent full proof, label the item `Unverified Lead` in Section 6 rather than presenting it as a confirmed finding.

### Phase 5 — Report Structure

Present one structured, sequentially numbered report so the user can approve, reject, or discuss items by number:

1. **Executive Diagnosis** — 3–6 concise bullets identifying the dominant sources of architectural drag, duplication, and broken assumptions across the stack.
2. **Coverage Table** — Every crate/package/subsystem from Phase 1 with status (`Checked`, `Partial`, `Pending Wave N`, or `Skipped`) and brief scope notes.
3. **Prioritized Findings** — Numbered continuously (`1`, `2`, `3`, ...) from highest leverage to lowest, grouped under:
   - **Group A: Rearchitecture & Subsystem Rewrites** (structural cuts that delete whole layers or fix broken core models)
   - **Group B: Broken Behavior & Root-Cause Fixes** (bugs, races, and workarounds that should be replaced, not preserved)
   - **Group C: Cross-Layer & Duplicate Consolidations** (Rust<->C++/TS boundary cuts, merged pipelines, unified schemas/resolvers)
   - **Group D: Deletions, Dead Surface & Dependency Cuts** (unused code, bindings, flags, shims, crates, CSS)
   - **Group E: Local Simplifications & Refactors** (ownership, error types, macro removal, specificity cleanup)

   Include these fields for **every** numbered finding:
   - **Location:** exact `path:line-line` range(s)
   - **Action:** `Rearchitect` | `Rewrite` | `Consolidate` | `Delete` | `Refactor`
   - **Impact / Effort:** `High | Medium | Low` for each
   - **Supersedes:** finding number(s) eliminated if this item is done first (or `None`)
   - **Problem (and broken behavior, if any):** concrete diagnosis of what is wrong, redundant, or broken today
   - **Consumers verified:** callers, bindings, configs, and tests checked
   - **Target design:** specific, simpler replacement (name the types, boundaries, or modules to merge/remove)
   - **Behavior / contract impact:** exact breaking changes, removed flags/APIs, security/data boundary touchpoints, or `None expected`
   - **Verification check:** smallest read/build/test command to validate once implemented

4. **Recommended Execution Order** — A short dependency-ordered sequence showing which high-level deletions or rewrites to do first so you skip superseded refactors.
5. **Justified Complexity (Keep As-Is)** — Non-obvious complex areas you inspected that genuinely earn their keep (such as `lld` dead-stripping crate boundaries, `blob:`-only Blitz sandbox invariants, zero-copy JSI buffer borrowing, or spec compliance), with a one-line reason each.
6. **Blind Spots & Unverified Leads** — Unchecked waves, missing local tools, external/plugin consumers, or runtime-only hypotheses needing confirmation.

Stop after delivering the report and wait for the user to choose which numbered items (or next wave) to act on.

### Post-Execution Summary (When Approved Findings Are Executed)

Before editing any files for approved findings, record exact baseline line counts (`wc -l`) for all target files. After implementing the user-selected findings and running verification, always end your final response with a **Net Lines Added, Removed, and Changed Breakdown** table reporting:

- Per modified, created, and deleted file: **lines added (`+`)**, **lines removed (`-`)**, **lines changed**, and **net line delta** (for example `+42 / -118 / ~19 changed (net -76 lines)`).
- Category subtotals (for example, modified implementation files, newly created modules, deleted files, and modified/created tests) plus the **grand total** lines added, removed, changed, and net delta across all touched files.
- Use `git diff --numstat` (or `git diff --shortstat`) when files are tracked, or exact before/after `wc -l` counts when files are untracked.
