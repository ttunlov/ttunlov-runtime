# ADR 40: Path-Filtered CI Pipeline, Reusable Setup Actions, and Selective Vendor Sync

## Context

[ADR 38](./038-content-addressed-ci-toolchain-prereleases-and-atomic-release-pipeline.md) established content-addressed GitHub Prereleases for LLVM and Static Hermes toolchains alongside an atomic `v*` release workflow. As the repository matured, three additional CI and developer-ergonomics pressures emerged: running full Rust and TypeScript verification unconditionally on every pull request wasted runner minutes on unrelated edits; duplicating bash packaging, tag-hashing, and submodule commands across `.github/workflows/` drifted from local `justfile` recipes; and syncing all of `vendor/` on every CI or release job cloned the large `vendor/hermes` submodule even when prebuilt Hermes archives were downloaded from prereleases.

Downstream users and CI pipelines also lacked first-party GitHub Actions to install a released `ttunlov` CLI or cross-compilation export templates cleanly without hand-writing `curl`, `tar --zstd`, and SHA-256 verification scripts.

## Decision

We will structure continuous integration as a path-filtered pipeline backed by a standardized `justfile` recipe hierarchy, publish reusable consumer setup composite actions under `.github/actions/`, and split vendor submodule synchronization by dependency so each workflow syncs only what it compiles.

The repository's `justfile` acts as the single source of truth for both local development and GitHub Actions:

- **Hierarchical check, format, lint, and test recipes:** All recipes follow `<verb>-<noun>` naming grouped and sorted alphabetically (`build-*`, `format-*`, `check-format-*`, `lint-*`, `typecheck-*`, `test-rust-*`, `test-typescript-*`, `package-*`, `sync-vendor-*`). TypeScript and web/docs formatting and linting invoke `ttunlov format` and `ttunlov lint` directly, and `resolve-toolchain-tag`, `package-llvm-runtimes{,-release}`, and `package-hermes{,-release}` absorb bash logic previously embedded in workflow YAML.
- **Selective vendor sync:** `sync-vendor` delegates to `sync-vendor-hermes`, `sync-vendor-rsvelte`, and `sync-vendor-svelte`. Workflows that consume prebuilt Hermes (`ci.yml` and `release.yml`) run only `just sync-vendor-rsvelte sync-vendor-svelte` (required by `ttunlov_compiler/build.rs` and `ttunlov_svelte_compiler/build.rs`), while `toolchain-hermes.yml` runs only `just sync-vendor-hermes`.
- **Path-filtered CI (`.github/workflows/ci.yml`):** A `changes` job (`dorny/paths-filter@v3`) gates a `rust` job (format → pedantic Clippy → type-check → unit tests) and a `typescript` job (format → lint → debug template assembly + CLI build → CLI and stdlib `tsrs` type-check → Rust integration/E2E when Rust changed → stdlib and CLI test suites). Both jobs invoke `.github/actions/free-disk-space` after checkout to prevent `ENOSPC` linker crashes on `ubuntu-24.04` runners, and `ci.yml` uses the debug profile everywhere while `release.yml` and the `toolchain-*.yml` prerelease workflows opt into `*-release` / `--release`. Rust changes transitively trigger the `typescript` job because `stdlib/` and `cli/` depend on the compiled runtime and compiler bridge.
- **Typed action inputs and consumer setup actions:** `.github/actions/resolve-toolchain` accepts typed `platform`, `architecture`, and `runner` inputs instead of JSON strings. `.github/actions/setup-ttunlov` and `.github/actions/setup-ttunlov-template` download SHA-256-verified `v*` release archives (`ttunlov-cli-*` as a self-contained `bin/` + `lib/` bundle and `ttunlov-template-*`), exposing the CLI on `PATH` and extracting templates into `<ApplicationDirectories.cache>/templates/<version>/<triple>/` (keyed by the CLI project identifier `com.github.ttunlov.ttunlov-runtime.cli`). Local development and CI builds stay strictly self-contained inside the repository by extracting LLVM to `toolchain/dist/llvm/` and passing `--toolchain-directory` and `--template-directory` directly to `target/stage1/ttunlov` and `target/stage2/bin/ttunlov`. Workflows install only the pinned `TTUNLOV_RUST_NIGHTLY` toolchain (with `rust-src` only in `release.yml`), pass `TTUNLOV_RUNTIME_HEADLESS=1` (exposed to TypeScript via `ttunlov:runtime/environment`'s `IS_HEADLESS`) for headless UI tests, and omit `apt-get` steps for tools preinstalled on `ubuntu-24.04`.

## Status

Accepted

## Consequences

CI runs stay fast and strictly aligned with local `just` commands: pure TypeScript changes skip Rust lint and unit test builds, CI and release jobs avoid cloning `vendor/hermes`, and downstream repositories can adopt `ttunlov` in CI with two declarative `uses:` steps. Centralizing packaging and tag computation in `justfile` removes inline bash drift across workflows.

On the trade-off side, `ci.yml`'s `typescript` job still requires `rust-src` and template assembly when verifying changes against the current working tree rather than a previously released binary, and adding a new vendored submodule requires adding a corresponding `sync-vendor-<name>` recipe and updating the workflows that compile it.
