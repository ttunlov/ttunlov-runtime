# ADR 14: Colocated TypeScript Test Architecture and Deferred Standard Conformance Suites

## Context

Verifying `ttunlov`'s TypeScript standard library, networking stack, UI engine, and self-hosted CLI subcommands ([ADR 11](./011-self-hosted-typescript-cli-bootstrap-target-matrix-and-caching.md)) requires fast, maintainable test execution that exercises `ttunlov test` (`ttunlov:test/runner` and `ttunlov:test/expect`) continuously while subjecting test code to the same `oxfmt`, `oxlint`, `ttunlov check`, and IDE diagnostics as production TypeScript. Embedding TypeScript test cases inside Rust integration strings would bypass TypeScript tooling and compile a separate native binary per test case.

At the same time, maintaining bespoke hand-written unit tests for standard global Web APIs (`stdlib/web/*`) and built-in ECMAScript APIs (`stdlib/js/*`) duplicates coverage already provided far more thoroughly by the official W3C/WHATWG Web Platform Tests (WPT) and TC39 Test262 suites. Conversely, native ELF symbol-stripping verification (`nm`, `ldd`, release binary stripping) and Stage-2 bootstrap checks still require a thin Rust harness outside `ttunlov test` to avoid circular self-verification.

## Decision

We will organize all first-party TypeScript standard library and CLI tests as colocated `*.test.ts` suites executed by `ttunlov test`, retain a minimal Rust native-binary harness for ELF and bootstrap verification, and defer Web and ECMAScript conformance testing to official upstream suites:

1. **1:1 Colocated TypeScript Test Suites:** Every runtime module under `stdlib/` outside `ambient/`, `web/`, and `js/` (excluding pure type-only `types.ts` modules and upstream Svelte shims) and every module under `cli/shared/` and `cli/commands/` owns a sibling `<module>.test.ts` file executed via `just test-stdlib` (`target/stage2/ttunlov test --no-cache stdlib/`) and `just test-cli` (`target/stage2/ttunlov test --no-cache cli/`). Shared test-only helpers inside `stdlib/` use the `*.spec.ts` suffix so they are ignored by both `ttunlov test` directory discovery and `ttunlov api-reference` extraction ([ADR 12](./012-native-oxc-api-reference-extraction-and-cli-rendering.md)).
2. **Directory Discovery and Multi-Directory Root Resolution in `ttunlov test`:** When `ttunlov test` receives directory paths (or defaults to the current working directory), it filters walked entries strictly to `*.test.ts` and `*_test.ts` files while still allowing arbitrary explicit file or glob arguments. When discovered test files span subdirectories without an enclosing `ttunlov.toml`, `ttunlov test` computes their common ancestor directory as the bundler project root so root-relative harness imports resolve cleanly.
3. **In-Process Speed and Behavioral Naming:** Suites test public module contracts directly in-process by default, reserving child-process compilation (`ttunlov compile` / `ttunlov run` with `--no-cache` when executed concurrently via `Promise.all`) strictly for process-boundary behavior (signals, exit hooks, `--embed-directory`, `fork()`/`spawn()`, CLI subcommands, and compile-time diagnostics). Test names and filenames describe observable API contracts rather than internal milestones or bootstrap stages.
4. **Thin Rust Native-Binary E2E Suite:** `crates/ttunlov_bootstrap_cli/tests/e2e.rs` retains only native binary inspection (`capability_stripping.rs`, verifying `nm`/`ldd` symbol stripping and release linkage) and a minimal `bootstrap_smoke.rs` check confirming that the Stage-2 binary runs `--version` and that `ttunlov test` returns accurate pass/fail exit codes.
5. **Deferred Official Web and JS Conformance Suites:** Hand-written test files are excluded from `stdlib/web/`, `stdlib/js/`, and `stdlib/ambient/`; full conformance coverage for standard Web APIs and built-in ECMAScript APIs is deferred to adapted WPT and Test262 harnesses as recorded in [ADR 21](./021-permanently-excluded-and-deferred-platform-apis.md). Only `ttunlov`-specific runtime integrations (such as `BroadcastChannel` routing across `fork()` and `spawn()`) remain covered in first-party `stdlib/` tests.

## Status

Accepted

## Consequences

Compiling all colocated stdlib suites into a single native test runner binary exercises `ttunlov test` continuously, runs hundreds of stdlib assertions in roughly 20 seconds, and subjects every test file to `oxfmt`, `oxlint`, and strict TypeScript type-checking. Separating pure in-process unit tests from process-boundary integration tests also makes regressions faster to isolate and keeps `crates/ttunlov_bootstrap_cli` lean.

On the negative side, standard Web APIs and ECMAScript built-ins carry lighter automated regression coverage until the deferred WPT and Test262 runners are integrated, and tests that invoke `ttunlov compile` or `ttunlov run` concurrently against the same project directory must pass `--no-cache` (or use isolated subdirectories) to avoid racing on `.ttunlov/cache/`.
