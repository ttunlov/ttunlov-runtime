# ADR 42: Object-Capability RPC Core (`ttunlov:rpc/*`) and Pluggable Codec Architecture

## Context

`ttunlov` previously coupled typed remote procedure calls to HTTP and `ttunlov:webapp/router` inside `ttunlov:webapp/rpc` ([ADR 32](./032-modular-webapp-framework-typed-rpc-vfs-routes-and-ssr-loaders.md)), relying on `defineProcedure`, `defineAggregate`, `defineSubscription`, and HTTP `status` codes. While well suited to HTTP web applications, that coupling prevented reusing a single RPC model across `ttunlov`'s other communication boundaries—WebSockets, raw TCP/Unix/QUIC/WebTransport streams, worker threads, child processes, and in-process channels.

At the same time, schema-heavy RPC systems add build-time codegen boilerplate, whereas object-capability protocols such as Cap'n Web and plain-object proxies such as Comlink (vendored read-only under `reference-materials/rpc/`) allow exposing ordinary TypeScript objects with full static type inference, promise pipelining, and automatic callback references. Adopting Cap'n Web's `class Foo extends RpcTarget` directly would conflict with `ttunlov`'s stdlib ban on classes ([ADR 17](./017-stdlib-first-web-api-thin-veneers-and-scoped-module-conventions.md)), and exposing remote stack traces across untrusted wire boundaries would leak internal host details.

## Decision

We will introduce a pure-TypeScript, transport-agnostic object-capability RPC core under the `ttunlov:rpc/*` namespace—starting with `ttunlov:rpc/errors`, `ttunlov:rpc/codec`, `ttunlov:rpc/types`, and `ttunlov:rpc/session`—while deferring concrete transport modules (`memory`, `http`, `websocket`, `stream`, `channel`) and future `ttunlov:webapp/rpc` integration to subsequent stages.

We will separate the core into four focused modules:

- **`ttunlov:rpc/errors` (`stdlib/rpc/errors.ts`):** Defines distinct `Error` subclasses with uniform `(message?, options?)` constructors and zero string error codes: `RPCError`, `RPCTransportError`, `RPCSerializationError`, `RPCMethodNotFoundError`, `RPCDisposedError`, and `RPCRemoteError` (carrying `remoteName` and `message` for non-built-in remote errors). Standard JavaScript built-in errors reconstruct as their native classes, and stack traces never cross the wire.
- **`ttunlov:rpc/codec` (`stdlib/rpc/codec.ts`):** Exports the `RPC_ENCODING` constant enum (`"json"`, `"binary"`, `"structured"`), the narrowed `RPCWireEncoding` union, the pluggable `RPCCodec` interface (`contentType`, `encoding`, `encode`, `decode`), and the default `JSON_RPC_CODEC`. Wire transports default to JSON with rich value tagging (`undefined`, `bigint`, `Date`, `Uint8Array`, `URL`, `RegExp`, `Map`, `Set`, `Error`, stubs, and promises), while callers needing binary framing can pass an `RPCCodec` backed by `ttunlov:serialize/{cbor,msgpack}` and structured-clone transports skip byte encoding entirely.
- **`ttunlov:rpc/types` (`stdlib/rpc/types.ts`):** Declares the message-level `RPCTransport`, `RPCCallContext`, `RPCSessionLimits` (`maximumDepth`, `maximumExports`, `maximumImports`), `RPCSessionOptions`, `RPCSession` (`AsyncDisposable` with `disposed`, `remote`, and `onClose(reason: Error | undefined): Disposable`), `RPCTarget`, `RPCResolved`, `RPCStub` (accepting pipelined `RPCPromise` arguments), and `RPCPromise` (with `.map()`).
- **`ttunlov:rpc/session` (`stdlib/rpc/session.ts` over `stdlib/rpc/_session/*`):** Implements `createRPCSession(transport, options?)`, `byReference(object)`, `isRPCTarget(value)`, and `getRPCCallContext()`. Sessions expose an optional plain `options.local` object symmetrically paired with `session.remote`, export bare functions automatically by reference, pass plain data objects by value, and pin explicit `byReference()` objects in a refcounted per-session export table. Un-awaited calls pipeline in a single round trip, `using _ = remote.notify(...)` emits zero-response fire-and-forget notifications (`push` + `release`, no `pull`), and `.map()` records and evaluates remote element mappings in one round trip. Per-call `{ path, signal }` metadata flows through `AsyncContext` ([ADR 19](./019-rust-backed-temporal-intl-async-context-and-core-web-primitives.md)) so app context composes via `ttunlov:shared/dependency-injection` without polluting client signatures. Releasing stubs or closing/dropping a transport aborts in-flight calls and disposes every remaining exported target to prevent server leaks.

Client streaming and bidirectional streaming are intentionally excluded for now so the core protocol maintains universal parity across all transports including browser HTTP.

## Status

Accepted

## Consequences

Any transport capable of sending and receiving logical messages can now host full bidirectional, statically typed, promise-pipelined RPC with zero classes, zero schema codegen, zero `define*` boilerplate, and deterministic server-side resource cleanup. Keeping `ttunlov:rpc/*` pure TypeScript ensures browser portability and zero native capability linkage ([ADR 18](./018-pure-typescript-stdlib-build-time-tables-and-heavy-native-engines.md)), while `RPCCodec` keeps the default bundle free of binary serializers.

As trade-offs, returning stateful server-pinned objects requires an explicit `byReference(...)` wrapper, cross-session stub forwarding is rejected with `RPCSerializationError` rather than proxied automatically, and `ttunlov:webapp/rpc` temporarily remains on its existing HTTP route-builder API until transport modules and webapp integration are built on top of `ttunlov:rpc/*`.
