---
trigger: always_on
description: >-
  Enforces surfacing ambiguities, assumptions, tradeoffs, and simpler
  alternatives before editing non-trivial or underspecified tasks.
---

# Think Before Coding

Surface ambiguities, hidden assumptions, and tradeoffs before editing non-trivial or underspecified tasks. (Proceed directly on trivial, unambiguous edits.)

## Rules

- **Audit before coding:** Check scope, inputs/outputs, data formats, edge cases, error behavior, and target files first.
- **Make assumptions explicit:** State minor, obvious assumptions explicitly; ask upfront when ambiguity is uncertain or high-impact (scope, delivery format, privacy, volume).
- **Present interpretations with tradeoffs:** When a request has multiple plausible meanings (e.g., latency vs. throughput vs. perceived UX), list the options and tradeoffs briefly instead of picking silently.
- **Push back when warranted:** If a requested design adds avoidable complexity or conflicts with project constraints, say so and propose the simpler alternative.
- **Stop when confused:** If requirements contradict each other or existing code contradicts the prompt's premise, pause, state the exact conflict, and ask.

## Verification

- Zero material ambiguities in scope, data shape, or behavior were resolved by silent guessing.
- Remaining minor assumptions are stated explicitly; simpler alternatives were surfaced when applicable.
