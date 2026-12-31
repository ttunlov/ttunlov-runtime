---
trigger: glob
globs: "stdlib/**/*.ts, stdlib/**/*.d.ts"
description: >-
  Enforces ttunlov stdlib API design: factory functions + readonly interfaces,
  unmodified Web APIs, namespace topology, pure-TS portability, and disposal.
---

# TypeScript Standard Library API Design

Design `ttunlov:*` modules to match modern Web Platform and JS core ergonomics (clear verbs, Web primitives, options objects, `AbortSignal`, `using`/`await using`). Generic TS syntax lives in `typescript-coding-conventions.md`.

## Rules

- **Factories + interfaces over classes:**
  - Construct stateful handles with factory functions (`createStyler`, `createMatcher`, `openWindow`, `serve`, `connect`, `spawn`) returning `readonly`-first `interface`s. Provide stateless top-level convenience functions alongside factories when single-use calls are common (e.g., `ttunlov:text/ansi`, `ttunlov:toolchain/formatting`).
  - Use a single options object for multi-argument creation/subscription APIs (`serve(options)`, `watch({ paths, onEvent, recursive?, signal? })`). Extract shared operation interfaces when 2+ formats share a contract (`Archive<T>`, `RandomAccessSource`, `FluentFormatter`).
  - **Forbid `class` across `stdlib/`** (both exported and internal, including parser/serializer state) except for `Error` subclasses and spec-mandated Web IDL classes in `stdlib/web/*`. Never wrap stateless operations in dummy objects/classes.
- **Web Platform & JS core alignment:**
  - Accept/return standard Web types (`Uint8Array`, `ArrayBuffer`, `Blob`, `File`, `URL`, `Request`, `Response`, `ReadableStream`, `WritableStream`, `AbortSignal`, `FileSystemDirectoryHandle`).
  - Keep `globalThis` Web APIs 100% unmodified—never add `ttunlov` fields/methods to `RequestInit`, `ResponseInit`, `WorkerOptions`, `FileSystemDirectoryHandle`, or `navigator.storage.getDirectory()`. Layer `stdlib/web/*` shims over flat `ttunlov:*` modules (`ttunlov:io/filesystem`, etc.) with zero duplicate paths.
  - Use `.bytes()`/`.text()`/`.stream()` for archive/binary entry views (`ttunlov:archive/*`), `RandomAccessSource` (`{ readonly byteLength: number; readAt(offset, target): Promise<number> }`) alongside `Blob` for seekable reads (short-read loops inside stdlib), and `JSON`-aligned `parse()`/`stringify()` across `ttunlov:serialize/*` sharing `Reviver`/`Replacer` from `ttunlov:serialize/types`.
  - Never invent Node.js primitives (`Buffer`, `EventEmitter`, `fs.Stats`, callback-last APIs), custom byte wrappers, or short CLI flags (`-o`, `-w`; use long flags only in `ttunlov:cli/command`).
- **Focused functions, naming & enums:**
  - Expose distinct functions with narrow native return types (`alert`/`confirm`/`askCancelable`, `format`/`check`) instead of mode-enum megafunctions or positional booleans. Keep positional params to 1–2 required inputs plus a trailing `readonly` `options?: <Name>Options`.
  - Write capitalized acronyms in **ALL CAPS** (`HTTPServer`, `TLSClientOptions`, `CBORTag`, `RGBColor`, `RGBAColor`, `renderToHTML`, `baseURL`, `publicIP`, `certPEM`), keep portmanteaus/brands normal (`MsgPack`, `WebSocket`, `WebTransport`, `WebRTC`, `FileSystem`), and keep all-lowercase enum keys/values lowercase (`LANGUAGES.tsx === "tsx"`).
  - Model constant enums as plain `SCREAMING_SNAKE_CASE` `as const` objects + `PascalCase` indexed union types—**never wrap in `Object.freeze(...)`**. Share one canonical enum and export narrowed derived union aliases for subsets (`CatchableSignal`, `FormatLanguage`, `LintLanguage`, `SymbolLanguage`).
- **Namespace topology, sharing & pure-TS portability:**
  - Use flat two-level `ttunlov:<domain>/<name>` specifiers (`app`, `archive`, `async`, `bytes`, `cli`, `compression`, `concurrency`, `crypto`, `encoding`, `identifiers`, `io`, `net`, `platform`, `random`, `richtext`, `rpc`, `runtime`, `serialize`, `shared`, `svelte`, `test`, `text`, `toolchain`, `webapp`). No 3-level paths or `index.ts` barrels.
  - Factor multi-module domain contracts into `ttunlov:<domain>/types`, format-agnostic helpers into `ttunlov:<domain>/values`, or dedicated domain modules (`ttunlov:net/tls`, `ttunlov:toolchain/languages`). Keep `ttunlov:shared/*` (`types`, `errors`, `values`, `listeners`, `async`, `assets`) strictly domain-agnostic.
  - **Never re-export `ttunlov:shared/*` types** (`RGBColor`, `Disposable`, `AsyncDisposable`) from consuming domain modules—callers import them directly from `ttunlov:shared/*`.
  - Prefer **pure-TS, browser-portable** implementations when OS syscalls or heavy Rust engines aren't needed (`app/{accelerator,menu}`, `archive/{tar,vfsar}`, `encoding/*`, `identifiers/*`, `platform/{text,url}`, `random/*`, `richtext/{html,markdown}`, `rpc/*`, `serialize/{cbor,csv,json5,jsonc,jsonl,msgpack,structured-clone,toml,yaml}`, `cli/command`, `bytes/*`, `text/{ansi,case,fluent,format,glob,jinja2,lines,media-types,similarity,slugify,strings}`, `shared/*`, `webapp/*`). Keep them free of host RPC/`__ttunlov_*` globals; generate large spec tables (`mime_guess`, WHATWG HTML5 entities, `deunicode`) in `crates/ttunlov_compiler/build.rs`. Keep pure helpers lazy about native channels (`/* #__PURE__ */`) for tree-shaking.
  - Split large modules into acyclic `@module` + `@internal` directory-private submodules (`_<name>/*.ts`) registered in `crates/ttunlov_compiler/src/stdlib.rs`. Any `ttunlov:*` entrypoint with a sibling `_<name>/` directory MUST be a **pure `@module` re-export facade** (zero implementations, types, or constants in the barrel file). Large ambient `stdlib/{web,js}/*` boot shims split into private `_<name>/*.ts` helpers registered in `define_internal_shim_modules!` and imported via **extensionless relative paths** (`"./_streams/types"`, `"./types"`), never exposed as `ttunlov:*` specifiers. Where native-backed modules have single-realm equivalents (`async/locks`, `runtime/channels`), provide pure-TS `Symbol.for(...)` `globalThis` fallbacks when native bridges are absent.
  - Pure-TS parser/serializer hygiene: use `charCodeAt` + span-slicing over per-char concat, hoist static regexes to module scope, use `Object.hasOwn` and prototype-safe `defineOwnProperty` (`Object.defineProperty` for `__proto__`), and avoid extra `ArrayBuffer` copies on UTF-8 subviews.
  - Keep `ttunlov:toolchain/*` source ops pure/in-memory (`format`, `lint`, `extract`); use explicit file paths for binary/bundle ops (`packaging`, `signing`) decoupled from template discovery.
  - Route all toolchain, template, CLI, and project paths through `ttunlov:toolchain/pathing`: other `ttunlov:toolchain/*` modules must accept structured directory handles (`ProjectDirectories`, `ProjectCacheDirectories`, `TemplateDirectory`, `TemplateDirectories`, `ToolchainDirectories`) instead of raw path strings, with caching controlled per consumer via `shouldUseCache?: boolean`.
  - Never add non-standard globals, use `export default`, expose `__ttunlov_*`/`.rodata` buffers, or create speculative shared modules.
- **Lifecycle, disposal & errors:**
  - Resource-owning handles extend `Disposable`/`AsyncDisposable` from `ttunlov:shared/types` (not `globalThis`), implement runtime `readonly disposed: boolean`, make disposal idempotent, and flip `disposed = true` synchronously when `[Symbol.asyncDispose]()` starts.
  - Model multi-listener events as `onX(handler): Disposable` backed by `createListenerRegistry` (`ttunlov:shared/listeners`). Decompose `registry.add` directly (`onX: listeners.add`) whenever no extra guard is needed, and wire `0 → 1` / `1 → 0` native subscribe/teardown hooks through `createListenerRegistry(setup)` instead of manual empty-checks. Pass 1-to-1 callbacks (`onRequest`, `onConnection`, `onDatagram`, `onPeer`, `onEvent`) on `options`. Never inherit from `EventTarget`, invent `.on()`/`.off()`, or expose `.close()` without disposal symbols.
  - Use `async function*`/`for await` where lowered by OXC, and `AsyncContext.Variable` / `createDependencyContext()` (`ttunlov:shared/dependency-injection`) for request-scoped state across `await`.
  - Define one named `Error` subclass per failure category (`constructor(message?, options?)`, `this.name = "<ClassName>"`) with zero string error codes/opaque `.code` enums, and write error messages in uniform sentence case without a trailing period. Reuse `UnsupportedPlatformError` (`ttunlov:shared/errors`); throw `DOMException`/`TypeError`/`RangeError` for Web APIs and argument checks. Never return `{ ok: false, error }` or throw generic `Error`.

## Verification

- `tsrs` (`isolatedDeclarations` + `exactOptionalPropertyTypes`), `./target/stage2/ttunlov lint`, `oxfmt --check`, and `just generate-api-reference` all pass cleanly.
- Docs follow `typescript-documentation.md` (`@example`, no `;`/`—`, zero standards/working-group refs, sorted backticked `@throws`, `@supports native` first on native-interacting non-Web/non-JS runtime constructs).
