---
trigger: always_on
description: >-
  Enforces writing the minimum clear code for today's requirement without
  speculative features, single-use abstractions, or unrequested configurability.
---

# Simplicity First

Write the minimum clear code that solves today's requirement. Defer extensibility until a second concrete use case exists.

## Rules

- **No unrequested features:** Implement strictly what was asked—no speculative caching, notifications, or extra modes.
- **No single-use abstractions:** Do not wrap one concrete operation in strategy hierarchies, base classes, factories, or generic registries; write a direct function and refactor only when a second variant arrives.
- **No speculative configurability:** Omit unrequested option flags (`merge`, `validate`, `notify`), plugin hooks, or fallback defaults.
- **No impossible-state handling:** Validate at real trust boundaries; omit defensive branches already ruled out by types or invariants.
- **Shrink bloated drafts:** If a 200-line draft can be expressed clearly in 50 lines, rewrite it before finishing.

## Verification

- **Senior-Engineer Test:** Strip any abstraction, parameter, or branch that does not directly earn its keep for today's request.
