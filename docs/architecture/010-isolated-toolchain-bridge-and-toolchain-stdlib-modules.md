# ADR 10: Isolated Toolchain Bridge Static Library and `ttunlov:toolchain/*` Modules

## Context

Exposing `ttunlov`'s first-party toolchain engines—source formatting, linting, strict TypeScript type-checking, Rolldown bundling, Static Hermes AOT preparation, cross-platform binary packaging, cryptographic signing, and API symbol extraction—to compiled TypeScript programs (including the self-hosted `ttunlov` CLI, [ADR 11](./011-self-hosted-typescript-cli-bootstrap-target-matrix-and-caching.md)) requires bridging those Rust crates into the `ttunlov:toolchain/*` standard library namespace.

Directly adding toolchain crates (`ttunlov_compiler`, `ttunlov_api_reference`, `ttunlov_formatter`, `ttunlov_linter`, `ttunlov_toolchain_bridge`) to the root runtime Cargo workspace (`crates/ttunlov_host_template`) fails because the runtime workspace and toolchain workspace have incompatible transitive dependency graphs—most notably `icu_segmenter` 2.4.x in the runtime versus `tsrs` 7.1.0 / `icu_segmenter` 2.3.0 and patched `oxc` in the toolchain. Furthermore, naively linking a second Rust `staticlib` alongside `libhost_runtime.a` produces duplicate `std`, `alloc`, and `ttunlov_interop` symbols at final `lld` link time.

## Decision

We will isolate all native `ttunlov:toolchain/*` engines inside a standalone pure-C-ABI `staticlib` crate (`crates/ttunlov_toolchain_bridge/`) belonging to the isolated toolchain Cargo workspace (`crates/ttunlov_bootstrap_cli/Cargo.toml`), with zero dependency on `ttunlov_host_runtime` or `ttunlov_interop`.

Each toolchain bridge entrypoint exports a flat `extern "C"` RPC symbol (`ttunlov_toolchain_<module>_rpc`) plus a shared `ttunlov_toolchain_free_bytes` deallocator, emitting canonical `{"ok":...}` / `{"err":{"name","message","code?"}}` envelopes directly. During `templates/assemble_host_template.sh` (`just assemble-template`), `libttunlov_toolchain_bridge.a` is demand-linked via `ld.lld -r` with `-u` flags for every `ttunlov_toolchain_*` symbol, and all internal Rust `std`/`alloc`/crate symbols are localized via `objcopy -w -G 'ttunlov_toolchain_*' -G 'DW.ref.*'` before archiving into `libtoolchain_bridge.a` inside the export template ([ADR 3](./003-bundled-llvm-driver-export-templates-and-binary-size-profile.md)). Thin `define_toolchain_bridge!` wrappers in `crates/ttunlov_host_template/src/lib.rs` pass raw JSON envelopes straight through to JSI with zero double-parse or re-serialization when a `CapabilityId::Toolchain*` capability is live, and the native linker passes `libtoolchain_bridge.a` only when a `Toolchain*` capability survives dead-code stripping ([ADR 2](./002-capability-scoped-workspace-crates-and-link-time-stripping.md)).

The ten modules shipped under `ttunlov:toolchain/*` are:

- `ttunlov:toolchain/languages` (`stdlib/toolchain/languages.ts`, pure TypeScript): shared `LANGUAGES` enum, `Language` union, and `detectLanguageFromExtension(filePath)`.
- `ttunlov:toolchain/sourcemap` (`stdlib/toolchain/sourcemap.ts`, pure TypeScript): ECMA-426 Source Map v3 parser (`parse`), binary-search 1-based position lookup, `sourceContentFor`, `mappings()` iterator, Hermes/JS stack-trace symbolication (`symbolicateStackTrace`), VLQ builder (`createSourceMapBuilder`), multi-stage `chain`, and coordinate `shift`.
- `ttunlov:toolchain/formatting` (`stdlib/toolchain/formatting.ts`, via `ttunlov_toolchain_format_rpc`): source-string formatting and checking (`FormatLanguage`, `FormatError`, `format`, `check`).
- `ttunlov:toolchain/linting` (`stdlib/toolchain/linting.ts`, via `ttunlov_toolchain_lint_rpc`): in-memory source linting with `ttunlov`'s locked `oxc_linter` profile (`LintLanguage`, `LintDiagnostic`, `LintError`, `lint`).
- `ttunlov:toolchain/typechecking` (`stdlib/toolchain/typechecking.ts`, via `ttunlov_toolchain_typechecking_rpc`): project-scoped strict TypeScript and Svelte 5 type-checking (`createTypeChecker`, `TypeChecker`, `TypeDiagnostic`, `TypeCheckError`) with optional `.tsbuildinfo` incremental caching (`buildInfoPath`) and structured diagnostic parsing.
- `ttunlov:toolchain/bundling` (`stdlib/toolchain/bundling.ts`, via `ttunlov_toolchain_bundling_rpc`): project-scoped, zero-typecheck bundler (`createBundler`, `Bundler`, `BundleError`) providing `bundleLibrary` (standard ESM keeping `ttunlov:*`/`svelte/*` external, optional `.d.ts` rollup) and `bundleApplication` (inlining `ttunlov:*`/`svelte/*`, bundling static workers, and returning surviving `usedModules`).
- `ttunlov:toolchain/compiling` (`stdlib/toolchain/compiling.ts`, via `ttunlov_toolchain_compiling_rpc`): project-scoped Static Hermes AOT preparation (`createCompiler`, `Compiler`, `CompileInput`, `CompileResult`, `CompileError`) running syntax lowering, two-domain capability liveness analysis, `__boot` closure wrapping, source-map shifting, and `app_config.c` generation.
- `ttunlov:toolchain/packaging` (`stdlib/toolchain/packaging.ts`, via `ttunlov_toolchain_packaging_rpc`): file-path-based per-platform packager factories (`createLinuxPackager`, `createWindowsPackager`, `createMacOSPackager`, `createIOSPackager`, `createAndroidPackager`) implementing Linux ELF `0o755` finalization, Windows PE32/PE32+ subsystem patching, 16 KB page-aligned universal fat Mach-O stitching, and macOS/iOS `.app` bundle and `Info.plist` generation ([ADR 4](./004-pure-rust-cross-platform-packaging-and-code-signing.md)).
- `ttunlov:toolchain/signing` (`stdlib/toolchain/signing.ts`, via `ttunlov_toolchain_signing_rpc`): file-path-based per-ecosystem signer factories (`createAppleSigner`, `createAndroidSigner`, `SigningError`) separating cryptographic code signing from bundle packaging.
- `ttunlov:toolchain/symbols` (`stdlib/toolchain/symbols.ts`, via `ttunlov_toolchain_symbols_rpc`): pure source-string AST, TSDoc, and Svelte 5 symbol extraction (`extract`, `SYMBOL_KINDS`, `MEMBER_KINDS`, `ModuleSymbols`, `ExtractedSymbol`, `SymbolExtractionError`) backed by `crates/ttunlov_api_reference` ([ADR 12](./012-native-oxc-api-reference-extraction-and-cli-rendering.md)).

To support Rust's `std::fs::canonicalize` (`realpath(path, NULL)`) inside AOT binaries linking `ttunlov_compiler`, `tsrs`, and `rolldown`, `templates/generate_linux_stubs.sh` versions `realpath` at `GLIBC_2.3` in the x86-64 `libc.so.6` stub alongside `pthread_cond_*@GLIBC_2.3.2` so unversioned references never bind to the legacy `GLIBC_2.2.5` compat symbol.

## Status

Accepted

## Consequences

Normal user applications that do not import `ttunlov:toolchain/*` never link `libtoolchain_bridge.a` and incur zero binary-size or compile-time overhead. Self-hosted toolchain applications—including the `ttunlov` CLI—can link `libtoolchain_bridge.a` alongside `libhost_runtime.a` with zero symbol collisions and without unifying the runtime and compiler Cargo lockfiles. Keeping `DW.ref.*` global during `objcopy` localization preserves DWARF exception-handling personality relocations on Linux x86-64.

On the negative side, changes to `stdlib/` embedded inside `ttunlov_compiler` require re-assembling the host export template (`just assemble-template`) before binaries linking `libtoolchain_bridge.a` observe the updated standard library, and every new native toolchain module must register its `ttunlov_toolchain_*_rpc` symbol in both `assemble_host_template.sh` and `crates/ttunlov_host_template`.
