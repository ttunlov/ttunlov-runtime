# ADR 8: Locked Maximum-Strictness TypeScript Profile via tsrs and Isolated Ambient Type Environment

## Context

Allowing per-project `tsconfig.json` files creates fragmented type-checking semantics across codebases, lets projects disable null-safety or module-hygiene checks, and leaks ambient `@types/*` definitions that do not match the target runtime. Furthermore, invoking Node.js `tsc` or an external Go `tsgo` binary would violate `ttunlov`'s zero-prerequisite, single-binary distribution constraint ([ADR 3](./003-bundled-llvm-driver-export-templates-and-binary-size-profile.md)).

At the same time, user code running against `ttunlov` needs accurate, complete type definitions for modern ECMAScript (`Temporal`, `Intl`, `AsyncContext`, ES2024–ES2026), supported non-DOM Web APIs, Svelte 5 runes, scoped `ttunlov:*` modules, and Blitz DOM/animation interfaces—without exposing ambient `globalThis.window` or `globalThis.document` globals that encourage single-window browser assumptions ([ADR 36](./036-vendored-rsvelte-compiler-svelte-5-runtime-and-multi-window-scoping.md)).

## Decision

We will embed the Rust `tsrs` type checker and transpiler directly inside `crates/ttunlov_compiler` rather than shelling out to Node.js `tsc` or Go `tsgo`, and execute it under a single non-configurable, maximum-strictness compiler profile.

`tsrs` will enforce the following locked flags on all project `.ts`, `.svelte.ts`, `.tsx`, and virtual `.svelte` type units ([ADR 36](./036-vendored-rsvelte-compiler-svelte-5-runtime-and-multi-window-scoping.md))—as well as `ttunlov`'s own embedded `stdlib/` implementation modules:

- Soundness and strictness: `strict: true` (enabling `strictNullChecks`, `strictFunctionTypes`, `strictBindCallApply`, `strictPropertyInitialization`, `noImplicitAny`, `noImplicitThis`, `useUnknownInCatchVariables`, and `alwaysStrict`), `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`, `noImplicitOverride: true`, `noPropertyAccessFromIndexSignature: true`, `noImplicitReturns: true`, and `noFallthroughCasesInSwitch: true`.
- Dead-code prevention: `noUnusedLocals: true`, `noUnusedParameters: true`, `allowUnreachableCode: false`, and `allowUnusedLabels: false`.
- Erasable syntax, ESM hygiene, and untyped JavaScript interop: `erasableSyntaxOnly: true` (forbidding runtime `enum`, value `namespace`, parameter properties, and legacy experimental decorators), `verbatimModuleSyntax: true`, `isolatedModules: true`, `moduleDetection: "force"`, `noUncheckedSideEffectImports: true`, `module: "esnext"`, `allowImportingTsExtensions: true`, `allowJs: true` with `checkJs: false` (so local `.js` modules without sibling `.d.ts` files are staged into `tsrs_src/` and bundled cleanly without type-checking, short-circuiting `tsrs` entirely when no `.ts`/`.tsx`/`.svelte` inputs exist, while TypeScript files remain strictly checked), and `jsx: "preserve"` with automatic runtime transform when `.tsx` files are imported.

We will also lock `types: []` to block all external `@types/*` ambient pollution and inject an isolated `lib` environment consisting exclusively of five layers:

1. ECMAScript Core, ES2024–ES2026 additions, `Temporal`, `AsyncContext`, and ECMA-402 `Intl` ([ADR 19](./019-rust-backed-temporal-intl-async-context-and-core-web-primitives.md)), intentionally omitting `SharedArrayBuffer` ([ADR 21](./021-permanently-excluded-and-deferred-platform-apis.md)) so `ArrayBufferLike` resolves strictly to `ArrayBuffer`.
2. Supported non-DOM Web API globals, constructors, and `navigator` properties ([ADR 17](./017-stdlib-first-web-api-thin-veneers-and-scoped-module-conventions.md), [ADR 19](./019-rust-backed-temporal-intl-async-context-and-core-web-primitives.md)).
3. Blitz DOM, CSSOM, Web Animations (`Animation`, `Keyframe`, `KeyframeAnimationOptions`), `MediaQueryList`/`MediaQueryListEvent`, and `UIEvent` interfaces ([ADR 34](./034-blitz-gpu-ui-engine-and-per-window-document-architecture.md)) declared purely as ambient **type interfaces** without declaring `globalThis.window` or `globalThis.document` variables (omitting `HTMLCanvasElement` and WebGPU interfaces while deferred).
4. Svelte 5 ambient rune intrinsics (`$state`, `$derived`, `$effect`, `$props`, `$bindable`, `$inspect`, `$host`, and their sub-properties) and module declarations for `svelte` and `svelte/*`.
5. Full `declare module "ttunlov:*"` declarations for all scoped `ttunlov:*` modules, generated lazily on demand from the single-source `stdlib/` TypeScript implementations via `oxc_isolated_declarations` so `.ts` implementations and public `.d.ts` contracts never drift.

## Status

Accepted

## Consequences

Type-checking runs in-process in Rust with zero external runtime dependencies, and every `ttunlov` codebase adheres to identical soundness, erasable-syntax, and dead-code invariants. Omitting `SharedArrayBuffer` from `lib` eliminates `Uint8Array<ArrayBufferLike>` versus `BufferSource` variance friction, and omitting `globalThis.window` and `globalThis.document` prevents headless or multi-window code from accidentally depending on ambient browser globals.

Because the profile cannot be relaxed, developers migrating loose TypeScript code—or code using runtime `enum`s, unused parameters, or unchecked index access—must update their code to satisfy the strict profile. Additionally, because upstream `tsrs` remains under active development, `crates/ttunlov_compiler` must isolate any internal flag adjustments when upgrading `tsrs` versions.
