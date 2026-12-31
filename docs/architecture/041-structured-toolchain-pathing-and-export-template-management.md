# ADR 41: Structured Toolchain Pathing, Export Template Management, and Extracted Runners

## Context

As `ttunlov` matured from single-host development into cross-platform releases ([ADR 3](./003-bundled-llvm-driver-export-templates-and-binary-size-profile.md), [ADR 38](./038-content-addressed-ci-toolchain-prereleases-and-atomic-release-pipeline.md)), three related gaps emerged across `ttunlov:toolchain/*` ([ADR 10](./010-isolated-toolchain-bridge-and-toolchain-stdlib-modules.md)) and the self-hosted CLI ([ADR 11](./011-self-hosted-typescript-cli-bootstrap-target-matrix-and-caching.md)).

First, directory conventions were scattered across modules and options objects. `targeting`, `linking`, `bundling`, `typechecking`, and `testing` each accepted raw `templateDirectory`, `toolchainDirectory`, `projectRoot`, `cacheDirectory`, or `buildInfoPath` strings, making it easy for callers and third-party tooling to diverge on where CLI caches, templates, or `.ttunlov/cache/*` artifacts live. Moreover, `APPLICATION_DIRECTORIES` always scopes to the running binary's own identifier, so user programs importing toolchain modules had no portable way to locate the `ttunlov` CLI's cache directory.

Second, end-developers needed an explicit, verifiable way to install, list, remove, and prune prebuilt export templates published with GitHub Releases without adding automatic background downloads to `compile`, `run`, or `test`.

Third, `cli/commands/run.ts` had accumulated nearly 400 lines of debug host compilation, caching, and Unix-socket hot-reload orchestration ([ADR 13](./013-hybrid-hot-reload-and-state-preserving-hmr-architecture.md)), preventing reuse from custom tooling and keeping execution logic trapped inside the CLI layer. In addition, `ttunlov:cli/command` ([ADR 27](./027-declarative-cli-framework-option-loaders-and-stream-logger.md)) unconditionally reserved `--version` even on subcommands that did not declare a `version` string, blocking `--version <ver>` filters on template management commands.

## Decision

We will centralize all toolchain, export template, CLI, and project directory layouts inside `ttunlov:toolchain/pathing`, add explicit SHA-256-verified export template management in `ttunlov:toolchain/templating`, extract execution and hot-reload orchestration into `ttunlov:toolchain/running` and `ttunlov:toolchain/hot-reload`, and expose `ttunlov path` and `ttunlov templates` in the self-hosted CLI.

We will make `ttunlov:toolchain/pathing` the sole owner of toolchain directory layouts and forbid raw directory, cache, or `.tsbuildinfo` path strings in options objects of other `ttunlov:toolchain/*` modules. `CLI_DIRECTORIES` derives the `ttunlov` CLI's OS-standard directories by replacing the leaf identifier of `APPLICATION_DIRECTORIES` with `com.github.ttunlov.ttunlov-runtime.cli`. `createToolchainDirectories` (with default `TOOLCHAIN_DIRECTORIES` and deconstructed `resolveToolchainBinary`), `createTemplateDirectory` (flat `root`, `lib`, `include`, `dynamicLinker`), `createTemplateDirectories` (with default `TEMPLATE_DIRECTORIES` and deconstructed version/triple/target resolvers), and explicit `createProjectDirectories(rootDirectory, options?)` (exposing `ProjectDirectories` and `ProjectCacheDirectories`) provide pure pathing handles only. Each consuming module (`bundling`, `typechecking`, `linking`, `testing`, `running`, `hot-reload`) decides whether to read or write caches via `shouldUseCache?: boolean`.

We will implement `ttunlov:toolchain/templating` (`createTemplateStore` plus top-level convenience functions) to list, download or unpack local `.tar.zst` archives, verify SHA-256 digests against the compiled-in `TTUNLOV_TEMPLATES` manifest and `TTUNLOV_REPOSITORY_URL` ([ADR 39](./039-compile-time-build-metadata-and-version-derivation.md)), atomically stage and promote installations, remove individual targets, and prune old versions. Callers pass object-only targets (`ResolvedTarget` or `TargetSlice`), and checksum verification defaults to enabled with an explicit `shouldVerifyChecksum: false` opt-out. Neither the module nor the CLI ever auto-downloads templates during compilation, execution, or testing.

We will extract execution and development hot-reload from `cli/commands/run.ts` into `ttunlov:toolchain/running` (`createRunner`, `run`, `RunResult`) and `ttunlov:toolchain/hot-reload` (`startHotReload`, `HotReloadSession` as an `AsyncDisposable` handle), sharing debug host and shared-unit compilation through `ttunlov:toolchain/_running/build`.

We will add two CLI subcommands in `cli/`:

- `ttunlov path [concept]` prints only the bare path to `stdout` without logger text for any valid concept (`cache`, `config`, `data`, `executable`, `state`, `templates`, `toolchain`), or an aligned table / `--json` output when no concept is supplied.
- `ttunlov templates` provides `list [--installed] [--version <ver> | --all]` (sorted by version then target, table output only), `install [targets...] [--all] [--force] [--base-url <url>] [--archive <file>] [--no-verify-checksum]`, `remove <targets...> [--version <ver>]`, and `prune [--version <ver> | --all]`, all accepting `--templates-directory <path>`.

We will catch `TargetError` with `code: "TemplateMissing"` (directly or via `cause`) in `compile`, `run`, and `test` to print an actionable `ttunlov templates install <platform>/<arch>` hint and exit with status `1`. Finally, `ttunlov:cli/command` will reserve `--version` only when a command actually sets `version`, enabling subcommand `--version <ver>` options without conflicting with root CLI version output.

## Status

Accepted

## Consequences

Every `ttunlov:toolchain/*` module now shares a single, typed directory contract with zero duplicated path-joining or fallback logic, allowing third-party tools and tests to redirect caches, templates, or project layouts deterministically. End-developers receive explicit, checksum-verified template management and clear failure guidance instead of implicit network downloads, while `cli/commands/run.ts` shrinks to a thin wrapper over reusable `running` and `hot-reload` modules.

As trade-offs, callers migrating from earlier `ttunlov:toolchain/*` signatures must construct `ProjectDirectories`, `TemplateDirectory`/`TemplateDirectories`, or `ToolchainDirectories` handles instead of passing raw path strings, and `ttunlov` binaries built without a release template manifest require `--archive` together with `--no-verify-checksum` when installing templates. Additionally, reserving `--version` conditionally means a command author who adds `version` later to a command that already defines a `--version` option will hit a schema error at startup.
