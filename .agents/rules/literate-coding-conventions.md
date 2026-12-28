---
trigger: always_on
description: >-
  Enforces human-readable literate code: full-word descriptive naming, units in
  names, explicit steps, flat top-down structure, and intent-focused comments.
---

# Literate Coding Conventions

Write self-explanatory code primarily for human readers. Follow each language's standard casing (`snake_case`/`UpperCamelCase` + `///` in Rust; `camelCase`/`PascalCase` + JSDoc in TypeScript; full-word CSS classes/custom properties).

## Rules

- **Spell words and units in full:** Avoid clipped words or unit suffixes (`timeout_milliseconds`/`retryDelayMilliseconds`, `configuration`, `directory`, `request`, `response`, `maximum`, `minimum`, `index`—never `timeout_ms`, `cfg`/`config`, `dir`, `req`/`res`, `max`/`min`, `idx`).
- **Standard technical acronyms are allowed:** Use `RPC`, `IP`, `TCP`, `HTTP`, `URL`, `JSON`, `AST`, `IPC`, `FFI`, `DOM`, `CSS`, `UUID` in each language's casing (`rpc_client`/`RpcClient` in Rust; `ipAddress`/`HTTPClient` in TS).
- **Avoid vague names:** Replace generic labels (`data`, `info`, `value`, `result`, `temp`, `item`, `object`, `manager`, `utility`, `helper`) with concrete domain nouns.
- **Encode units and state in names:** Prefer `timeout_milliseconds`, `unverified_user_email`, `bytes_remaining`.
- **Name by action or result:** Use verbs for side effects (`load_workspace_configuration`, `writePacketHeader`); nouns/adjectives for pure accessors and conversions.
- **Boolean predicates:** Prefix with `is_`/`has_`/`can_`/`should_` (`is`/`has`/`can`/`should` in camelCase); avoid negated names (`is_not_ready`, `disableCache`).
- **Scope length:** Allow single-letter names only in tiny, obvious math/coordinate scopes (`x`, `y`); otherwise spell out (`line_index`, `entry`, `request`).
- **Explicit steps over cleverness:** Extract complex conditions, chained transforms, and non-obvious math into named intermediates. Replace magic literals with named constants; prefer enums/options structs over raw positional booleans. Favor clear control flow and explicit boundary types over terse one-liners or macro magic.
- **Top-down, flat structure:** Order files top-down (purpose -> core types/constants -> public entrypoints -> internal helpers). Keep one level of abstraction per function. Flatten nesting with early returns and guard clauses.
- **Intent-focused docs & comments:** Document public modules, types, traits/interfaces, and functions (role, inputs, outputs, invariants, failures). Explain _why_, never _what_—capture rationale, edge cases, protocol/spec constraints, safety invariants, and rejected alternatives.
