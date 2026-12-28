# ADR 6: Minimal Project Manifest and Deterministic Reverse-DNS Project Identifiers

## Context

Web applications rely on URL origins (`scheme://host:port`) to namespace persistent storage, caches, locks, and inter-context messaging. Ahead-of-time native executables and mobile bundles produced by `ttunlov` have no browser URL origin, yet they still require a stable, collision-resistant application identifier across several subsystems: OS base directories for data, config, state, and cache storage ([ADR 26](./026-host-filesystem-composable-vfs-and-zero-copy-embedded-archives.md)), default `--output` artifact filenames ([ADR 11](./011-self-hosted-typescript-cli-bootstrap-target-matrix-and-caching.md)), cross-process IPC and lock namespacing ([ADR 22](./022-aot-worker-threads-child-processes-ipc-and-coordinated-locks.md)), and platform package identifiers in desktop and mobile bundles ([ADR 4](./004-pure-rust-cross-platform-packaging-and-code-signing.md)).

Requiring every single-file script or quick prototype to author a mandatory manifest adds friction to `ttunlov run` and `ttunlov compile`. Conversely, deriving an identifier solely from the entry filename or directory basename risks collisions between unrelated projects (such as two separate `notes` directories) and breaks when a user runs `ttunlov` without configuring platform-specific bundle IDs. Furthermore, desktop base directories, Android `AndroidManifest.xml` `package` attributes, and Apple `Info.plist` `CFBundleIdentifier` values impose conflicting character constraints on `-` and `_`.

## Decision

We will assign every project a deterministic reverse-DNS `<PROJECT-ID>` that replaces browser URL origins across base directory isolation, default `--output` naming, mobile and desktop bundle identifiers, and cross-process IPC and lock namespacing.

Projects may place an optional manifest at `<PROJECT-ROOT>/ttunlov.toml` (where `<PROJECT-ROOT>` is the directory containing `<entry-point>`) specifying an explicit identifier:

```toml
[project]
identifier = "com.example.notes"
```

When `ttunlov.toml` is present, `cli/shared/manifest.ts` will validate `[project].identifier` strictly: it must contain at least two dot-separated lowercase segments (`seg1.seg2...`), where each segment begins with an ASCII lowercase letter (`[a-z]`) and contains only `[a-z0-9_-]`. Unknown table headers, top-level keys, and unknown keys inside `[project]` in `ttunlov.toml` will be rejected immediately with a validation diagnostic (alongside explicit subcommand option tables supported by `ttunlov:cli/toml`, [ADR 27](./027-declarative-cli-framework-option-loaders-and-stream-logger.md)), while extended packaging and code-signing fields remain deferred as recorded in [ADR 21](./021-permanently-excluded-and-deferred-platform-apis.md).

When `ttunlov.toml`, `[project]`, or `identifier` is omitted, the CLI will derive `<PROJECT-ID>` deterministically from `<PROJECT-ROOT>` by canonicalizing `<PROJECT-ROOT>`, sanitizing the final directory basename to lowercase ASCII `[a-z0-9_-]` (falling back to `"app"` if empty or prepending `"a"` if the first character is not `[a-z]`), computing the SHA-256 digest of the canonical UTF-8 absolute path, and formatting `ttunlov.<sanitized-basename>.h<sha256-prefix8>` (for example, `ttunlov.notes-app.h9f3a2c1d`).

At packaging and runtime boundaries, `ttunlov` will normalize `<PROJECT-ID>` per platform:

- On desktop targets (`windows`, raw `macos` binaries, and `linux`), `<PROJECT-ID>` is used verbatim for base directories and IPC namespacing.
- On Android (`.apk` and `.aab`), `-` is normalized to `_` when writing `AndroidManifest.xml`'s `package` attribute because Android requires `[a-zA-Z][a-zA-Z0-9_]*` per dot segment.
- On Apple bundles (`macos` `.app` and `ios` `.app`/`.ipa`), `_` is normalized to `-` when writing `Info.plist`'s `CFBundleIdentifier` because Apple and RFC 1034 bundle identifiers forbid underscores.

## Status

Accepted

## Consequences

Developers can run or compile any entry point with zero configuration while still getting isolated storage, caches, and IPC namespaces that do not collide with other directories of the same name. Opting into a branded identifier for distribution requires only a minimal `[project]` table in `ttunlov.toml`, and strict key rejection prevents silent typos from going unnoticed.

Because zero-config identifiers hash the canonical `<PROJECT-ROOT>` path, moving or renaming a project directory without an explicit `ttunlov.toml` changes its derived `<PROJECT-ID>` and starts with fresh base directories. Additionally, projects targeting both Android and Apple platforms must avoid relying on `-` versus `_` alone to distinguish two otherwise identical identifiers, as platform normalization folds those characters in opposite directions.
