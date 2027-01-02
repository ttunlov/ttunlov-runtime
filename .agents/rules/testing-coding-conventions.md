---
trigger: glob
globs: "**/*.rs, **/*.ts, **/*.c, **/*.cpp, **/*.h"
description: >-
  Enforces vertical-slice TDD (Red-Green-Refactor), public-seam testing,
  dedicated test files, boundary-only mocking, and deterministic verification.
---

# Testing Coding Conventions

Apply vertical-slice TDD across Rust crates, CLI compiler, TypeScript stdlib/CLI, and the C/C++ Static Hermes bridge.

## Targets & Placement

**Never place tests inline inside production source files.**

- **TS Stdlib (`stdlib/`):** 1:1 colocated `<module>.test.ts` for every runtime module outside `ambient/`, `web/`, and `js/` (run via `just test-typescript-stdlib` / `target/stage2/bin/ttunlov test stdlib/`). Use `ttunlov:test/runner` (`describe`, `test`), `ttunlov:test/asserts` (`AssertionError`, `assert`, `assertEquals`, `assertNotEquals`, `assertThrows`, `assertRejects`), and `ttunlov:test/expect` (`expect`), self-contained via `ttunlov:*` (never importing `cli/`). `ttunlov:test/runner` returns pure structured diagnostics without sorting or console I/O; `ttunlov:toolchain/testing` orchestrates sharded, manifest-cached execution and emits `onSuite`/`onShard` `Disposable` events; `cli/shared/test-reporter.ts` owns alphabetical sorting and console rendering. Shared helpers use `*.spec.ts` (ignored by `ttunlov test` and `ttunlov api-reference`). Do not add hand-written `*.test.ts` under `stdlib/{web,js,ambient}/` (deferred to WPT/Test262; keep only `ttunlov`-specific runtime integration tests like `BroadcastChannel` over `fork()`/`spawn()`).
- **Self-Hosted CLI (`cli/`):** 1:1 colocated `<module>.test.ts` for `cli/shared/*` and `cli/commands/*`, shared helpers in `cli/testing/helpers.ts` (`just test-typescript-cli` / `target/stage2/bin/ttunlov test cli/`).
- **Rust crates:** Separate unit test files (`src/tests.rs` or `src/<module>_tests.rs` wired via `#[cfg(test)] #[path = "<module>_tests.rs"] mod tests;`) and `tests/*.rs` integration tests—never inline `mod tests { ... }`.
- **Bootstrap/E2E & Hermes C/C++:** `crates/ttunlov_compiler/src/*_tests.rs`, `crates/ttunlov_bootstrap_cli/tests/e2e/{capability_stripping,bootstrap_smoke}.rs` (ELF/`nm`/`ldd` stripping + Stage-2 smoke), and `crates/ttunlov_host_runtime/tests/hermes_lean_integration.rs`.

| Tier            | Share | Scope                                                                                                                                  |
| :-------------- | :---- | :------------------------------------------------------------------------------------------------------------------------------------- |
| **Unit**        | ~80%  | `stdlib/**/*.test.ts`, `cli/shared/*.test.ts`, `crates/ttunlov_*/src/*_tests.rs`                                                       |
| **Integration** | ~15%  | Loopback `127.0.0.1:0` (`stdlib/net/*.test.ts`), `cli/commands/*.test.ts`, `crates/ttunlov_*/tests/*.rs`, `hermes_lean_integration.rs` |
| **E2E**         | ~5%   | `crates/ttunlov_bootstrap_cli/tests/e2e/{capability_stripping,bootstrap_smoke}.rs`                                                     |

## Rules

- **Iron Law & vertical slices (Red -> Green -> Refactor):**
  - Never write production behavior without a failing test first; if untested code was written, revert it and start from a failing test.
  - Slice vertically (**1 failing test -> minimal code -> green -> refactor while green -> repeat**), never horizontally (bulk upfront tests lock in imagined shapes).
  - Confirm the test fails for the expected missing behavior (not syntax/import errors) before implementing. Never loosen/delete a failing test to force green.
- **Test public seams & invariants:**
  - Assert strictly through public contracts (crate APIs/RPCs, CLI commands/diagnostics/exit codes, `hermes_bridge.h` C ABI, exported `ttunlov:*` modules + `tsrs` checks)—never private internals or call choreography.
  - Bug fixes always start with a failing reproduction test. Every relied-upon invariant (`blob:`-only UI sandbox, zero-GTK `ldd`, `lld --gc-sections` stripping, single-thread JSI affinity) must have an automated test.
- **Boundary-only mocking:** Mock only external system boundaries (OS portals, display servers, external services, hardware clocks, C bridge stubs). Prefer real local collaborators (`127.0.0.1:0`, `common::fresh_case_dir`, `TTUNLOV_RUNTIME_HEADLESS=1`). Never mock internal modules or sibling helpers.
- **DAMP clarity & determinism:**
  - Prefer readable top-to-bottom `Arrange -> Act -> Assert` (DAMP) over opaque shared test abstractions.
  - Name tests after behavior/outcome (`rejects unknown keys in ttunlov.toml`), never generic (`test_1`) or milestone/stage labels (`milestone1`, `stage1`).
  - Keep tests fast and isolated: prefer in-process over subprocesses; share expensive fixtures (`beforeAll`/`afterAll`); parallelize independent subprocesses with `Promise.all` + `--no-cache` (or isolated dirs); clean temp dirs with `await using dir = await createTemporaryDirectory(...)`; never depend on test order, shared mutable state, fixed ports, or `sleep` races.
- **Red flags (stop & fix immediately):** New test passes before production code is added; production code edited without a failing test run; bug patched without a failing regression test; completion claimed without observing exit code `0`.

## Verification

- Targeted runs:
  - TS: `target/stage2/bin/ttunlov test <path/to/module.test.ts>`
  - Crate: `cargo test -p <crate_name> <test_name>`
  - E2E: `cargo test --manifest-path crates/ttunlov_bootstrap_cli/Cargo.toml --all-features --test e2e <test_name>`
  - Hermes bridge: `cargo test -p ttunlov_host_runtime --test hermes_lean_integration`
- Full regression: `just check-typescript-stdlib` and `just test` (must exit `0`).
