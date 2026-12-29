# ADR 11: Self-Hosted TypeScript CLI, Stage-0 Bootstrap, Target Matrix, and Content-Addressed Caching

## Context

`ttunlov` executes a multi-stage compilation pipeline spanning Svelte 5 compilation, strict TypeScript type-checking, Rolldown bundling, Static Hermes C emission, Clang compilation, `lld` dead-stripped linking, and platform packaging. Exposing intermediate `.js`, `.c`, `.o`, or raw LLVM triples directly to end-developers would leak internal implementation details, complicate cross-compilation across desktop and mobile OSes, and produce diagnostics referencing generated C or bundled JS offsets.

Implementing the developer CLI itself in TypeScript using `ttunlov`'s own standard library (`ttunlov:cli/command`, `ttunlov:toolchain/*`, `ttunlov:io/filesystem`, `ttunlov:io/shell`, `ttunlov:io/logger`, `ttunlov:net/unix`, `ttunlov:archives/vfsar`, `ttunlov:serialize/toml`) dogfoods the full runtime and toolchain in a real AOT binary while eliminating duplicate Rust orchestration logic. However, compiling a self-hosted TypeScript CLI from a clean checkout requires a minimal, dependency-light bootstrapper that can produce the first runnable binary without circularity.

## Decision

We will implement the black-box `ttunlov` developer CLI in TypeScript under `cli/`, bootstrap it via a deterministic three-stage chain rooted in a minimal Rust Stage-0 compiler (`crates/ttunlov_bootstrap_cli`), standardize target resolution across five platforms, and cache intermediate build artifacts by content hash under `<PROJECT-ROOT>/.ttunlov/cache/`.

The CLI is built through a deterministic three-stage self-hosting chain (`just build-cli` / `just build-cli-release`):

1. **Stage 0 (`crates/ttunlov_bootstrap_cli` → `target/debug/ttunlov-bootstrap`):** A minimal pure-Rust bootstrapper with a single workspace dependency (`ttunlov_compiler`), no argument-parsing crate, and no TypeScript type-checking. It accepts `<entry.ts> <output-binary>`, bundles `cli/main.ts` with `rolldown`, lowers for Static Hermes, invokes `shermes`, `clang`, and `ld.lld` (with `--eh-frame-hdr` on Linux so `libunwind` unwinds JSI exceptions cleanly), and emits Stage 1.
2. **Stage 1 (`target/stage1/ttunlov`):** The self-hosted TypeScript CLI compiled by Stage 0, linking `libhost_runtime.a` and `libtoolchain_bridge.a` ([ADR 10](./010-isolated-toolchain-bridge-and-toolchain-stdlib-modules.md)) from the host export template.
3. **Stage 2 (`target/stage2/bin/ttunlov`):** Stage 1 compiles `cli/main.ts` itself (`target/stage1/ttunlov compile cli/main.ts --toolchain-directory target/stage2 --template-directory templates/<platform>/<arch> [--release]`), exercising full strict TypeScript type-checking, bundling, lowering, native linking, and platform packaging into a self-contained `bin/` + `lib/` CLI bundle (`bin/{ttunlov,shermes,clang,ld.lld|ld64.lld}` and `lib/clang/`).

All nine developer subcommands live under `cli/` using `ttunlov:cli/command` (strict long-flag-only, zero short flags, [ADR 27](./027-declarative-cli-framework-option-loaders-and-stream-logger.md)) with a global `--log-format <text|jsonl>` console logger (`ttunlov:io/logger`): `api-reference`, `bundle`, `check`, `compile`, `format`, `lint`, `run`, `symbolicate`, and `test`. Shared modules (`cli/shared/{targets,manifest,files,native-build}.ts`) handle target resolution, `ttunlov.toml` validation ([ADR 6](./006-project-manifest-and-deterministic-project-id-derivation.md)), language-driven file discovery, automatic parent/output directory creation (`ensureDirectory`/`ensureParentDirectory`, failing clearly if blocked by a non-directory), `.ttunlov/cache/` management, VFSAR directory embedding with symlink-cycle detection, and `shermes`/`clang`/`lld` invocation. By default, the CLI resolves bundled tools relative to `getExecutablePath()` (`dirname(dirname(getExecutablePath()))`) and export templates strictly from `<ApplicationDirectories.cache>/templates/<version>/<triple>/`, while `compile`, `run`, and `test` accept `--toolchain-directory <PATH>` and `--template-directory <PATH>` overrides so in-repo builds and tests remain 100% self-contained with zero writes outside the repository. Non-build `justfile` recipes (`check-format-*`, `lint-*`, `check-types-*`, `test-typescript-stdlib`, `test-typescript-cli`, `generate-api-reference`) prefer the in-repo `target/stage2/bin/ttunlov` when built and fall back to `ttunlov` on `$PATH`. `ttunlov compile` and `ttunlov check` enforce strict TypeScript type-checking via `ttunlov:toolchain/typechecking`, whereas `ttunlov run`, `ttunlov bundle`, and `ttunlov test` skip type-checking for fast iteration.

`ttunlov compile` accepts `--target-platform` (`windows`, `macos`, `linux`, `android`, `ios`, defaulting to the host OS), dash-case `--target-architecture` (`x86-64`, `x86`, `arm64`, `arm32`, `universal`), and `--release` (switching from debug `-O0` with embedded `bundle.js.map` to optimized `-Oz`/`--icf=all`/`--strip-all` with external `<output-path>.js.map`, [ADR 3](./003-bundled-llvm-driver-export-templates-and-binary-size-profile.md)). When `--target-architecture` is omitted, it resolves in three-tier priority: `universal` on multi-architecture platforms (`macos`, `android`), current host CPU architecture when targeting the host OS (`windows`, `linux`), and platform default (`x86-64` for `windows`/`linux`, `arm64` for `ios`) when cross-compiling. Invalid `(platform, architecture)` pairs fail upfront:

| `--target-platform` | `--target-architecture`                        | Default Arch                        | Internal Clang `--target` Triple(s)                                                                                 | Linker & Dead-Strip Flag            | Default `--output` & Format Discrimination           |
| :------------------ | :--------------------------------------------- | :---------------------------------- | :------------------------------------------------------------------------------------------------------------------ | :---------------------------------- | :--------------------------------------------------- |
| `windows`           | `x86-64`, `x86`, `arm64`                       | Host arch on Windows; else `x86-64` | `x86_64-pc-windows-gnu`, `i686-pc-windows-gnu`, `aarch64-pc-windows-gnu`                                            | `ld.lld` (`--gc-sections`)          | `<PROJECT-ID>.exe` (PE executable)                   |
| `macos`             | `universal`, `arm64`, `x86-64`                 | `universal`                         | `aarch64-apple-macos12.0`, `x86_64-apple-macos12.0`                                                                 | `ld64.lld` (`-dead_strip`)          | `<PROJECT-ID>` (Mach-O) or `<name>.app` bundle       |
| `linux`             | `x86-64`, `x86`, `arm64`, `arm32`              | Host arch on Linux; else `x86-64`   | `x86_64-unknown-linux-gnu`, `i686-unknown-linux-gnu`, `aarch64-unknown-linux-gnu`, `armv7a-unknown-linux-gnueabihf` | `ld.lld` (`--gc-sections`)          | `<PROJECT-ID>` (ELF executable)                      |
| `android`           | `universal`, `arm64`, `arm32`, `x86-64`, `x86` | `universal`                         | `aarch64-linux-android24`, `armv7a-linux-androideabi24`, `x86_64-linux-android24`, `i686-linux-android24`           | `ld.lld --shared` (`--gc-sections`) | `<PROJECT-ID>.apk` or `<name>.aab` (others rejected) |
| `ios`               | `arm64`                                        | `arm64`                             | `aarch64-apple-ios15.0`                                                                                             | `ld64.lld` (`-dead_strip`)          | `<PROJECT-ID>.ipa` or `<name>.app` (others rejected) |

`ttunlov run <entry-point> [--embed-directory <dir>] [-- <args>...]` builds for the host OS/architecture into `<PROJECT-ROOT>/.ttunlov/run/<entry-stem>`, embeds `bundle.js.map` for live stack rewriting ([ADR 9](./009-multi-entry-bundling-syntax-lowering-and-chained-source-maps.md)), forwards `-- <args>...` to `ttunlov:runtime/process`, and propagates the child exit code. `ttunlov bundle <entry-point> --output-file <path> [--output-declarations]` emits standard ESM (plus `.map` and optional rolled-up `.d.ts`) with `ttunlov:*` and `svelte/*` externalized. `ttunlov symbolicate <crash-log-file-or-stdin> --map <bundle.js.map>` decodes production stack traces offline.

Intermediate compilation artifacts (`tsrs`, Svelte outputs, `--embed-directory` VFSAR archives, `app_unit.c`, and target-keyed `app_unit.o`/`app_config.o` objects) are cached by content hash under `<PROJECT-ROOT>/.ttunlov/cache/`; when all inputs (`ttunlov.toml`, `importmap.json`, transitive sources, asset imports, embedded directory, and CLI flags) match, `ttunlov run` skips recompilation and linking entirely.

```mermaid
flowchart LR
  S1["Stage 1: Validation, Workers & tsrs"] --> S2["Stage 2: Svelte, Rolldown & OXC Analysis"]
  S2 --> S3["Stage 3: shermes & app_config.c"]
  S3 --> S4["Stage 4: Bundled Clang (.c to .o)"]
  S4 --> S5["Stage 5: lld Dead-Stripped Link"]
  S5 --> S6["Stage 6: Pure-Rust Package & Sign"]
```

## Status

Accepted

## Consequences

Every build of `ttunlov` dogfoods the full TypeScript standard library and toolchain bridge in a real AOT executable, keeps the Rust bootstrap surface minimal, and provides developers with a uniform black-box CLI with upfront target validation and incremental content-addressed caching.

Hiding intermediate stages means users cannot inject custom C compiler flags or linker scripts, `.ttunlov/cache/` consumes local disk space across target switches, and building the CLI from a clean checkout requires the two-hop Stage 0 → Stage 1 → Stage 2 bootstrap sequence.
