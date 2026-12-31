# ADR 39: Compile-Time Build Metadata (`ttunlov:platform/build`) and Toolchain Version Derivation

## Context

Compiled `ttunlov` applications and the self-hosted `ttunlov` CLI frequently need to inspect compile-time metadata about the binary itself: the toolchain version and build date, the LLVM target triple, normalized target CPU architecture and operating system, and whether the binary was compiled in debug or release mode. Reading that metadata from `ttunlov.toml` at runtime forces projects (including the CLI) to maintain duplicate version strings in manifests, prevents Rolldown from constant-folding target-specific or debug-only branches, and cannot reflect cross-compilation targets passed via `--target-platform`, `--target-architecture`, or `--release`.

At the same time, `ttunlov:platform/operating-system` previously reported raw host architecture names while `ttunlov compile` accepted dash-case target architectures (`x86-64`, `x86`, `arm64`, `arm32`), creating an avoidable taxonomy mismatch between runtime host introspection and compile-time target metadata.

## Decision

We will expose compile-time toolchain and target metadata as tree-shakeable, constant-folded exports in a dedicated `ttunlov:platform/build` module (`stdlib/platform/build.ts`), align `ttunlov:platform/operating-system`'s `ARCHITECTURE` enum with target architecture names, and derive the toolchain version exclusively from build tooling rather than `cli/ttunlov.toml`.

`ttunlov:platform/build` exports seven compile-time constants backed by lexical `$ttunlov_*` declarations injected during compilation:

- `TTUNLOV_VERSION: string` and `TTUNLOV_BUILD_DATE: number` (compact UTC ISO integer `YYYYMMDD` for direct numeric comparison), generated at Rust build time by `crates/ttunlov_compiler/build.rs` into `build_metadata_table.js`. When `TTUNLOV_VERSION` is unset in the environment, `build.rs` falls back to `"0.0.0"`, and `TTUNLOV_BUILD_DATE` defaults to `SOURCE_DATE_EPOCH` or the current UTC date.
- `TARGET_TRIPLE: string`, `TARGET_ARCHITECTURE: Architecture`, `TARGET_OPERATING_SYSTEM: OperatingSystem`, `IS_RELEASE: boolean`, and `IS_DEBUG: boolean` (`!IS_RELEASE`), injected per compilation by `BuildTargetMetadata::render_platform_build_overrides()` in `crates/ttunlov_compiler/src/frontend.rs` when Rolldown loads `ttunlov:platform/build`.

`ttunlov:platform/operating-system` standardizes `ARCHITECTURE` (`x86-64`, `x86`, `arm64`, `arm32`, excluding `universal`) so `TARGET_ARCHITECTURE` reuses the exact `Architecture` union type. Build tooling (`justfile` and `.github/workflows/release.yml`) computes `TTUNLOV_VERSION` as the exact `v*` tag on `HEAD` (stripping the leading `v`) or the short `HEAD` commit hash when untagged, removing `version` from `cli/ttunlov.toml`. The CLI formats `ttunlov --version` directly from `ttunlov:platform/build` as `ttunlov <version> <triple> <release|debug>`.

## Status

Accepted (extended with `TTUNLOV_REPOSITORY_URL` and `TTUNLOV_TEMPLATES` in [ADR 41](./041-structured-toolchain-pathing-and-export-template-management.md))

## Consequences

Because target and profile values are emitted as lexical `const` literals inside the virtual `ttunlov:platform/build` module before Rolldown bundling and OXC compression, `if (IS_DEBUG)` and target-gated branches constant-fold away completely in `--release` binaries with zero runtime overhead and zero native capability linkage. Sharing one `Architecture` taxonomy between `ttunlov:platform/operating-system` and `ttunlov:platform/build` eliminates string translation glue, and deriving `TTUNLOV_VERSION` from Git tags or commit hashes prevents stale manifest versions.

As a trade-off, cross-compiling a binary requires forwarding `BuildTargetMetadata` through `ttunlov:toolchain/bundling` so `ttunlov:platform/build` reflects the target rather than the host compiler, and local untagged builds display a commit hash (or `"0.0.0"` when built directly with `cargo` outside `just`) instead of a semantic release number.
