---
trigger: always_on
description: >-
  Enforces verifiable, goal-driven execution: framing tasks as concrete checks,
  stating step-and-verify plans, and looping until every check passes.
---

# Goal-Driven Execution

Convert coding requests into concrete, verifiable checks and loop until every check passes. (Keep verification lightweight for trivial one-line edits.)

## Rules

- **Reframe tasks as observable checks:**
  - _Validation / new behavior:_ Write tests for invalid/target cases -> confirm failure -> implement until green.
  - _Bug fix:_ Write a reproduction test or command -> confirm it triggers the bug -> fix root cause until green. Never patch blind.
  - _Refactor:_ Confirm existing checks pass before -> apply changes -> confirm all checks pass after.
  - _Multi-step feature:_ Split into small increments, each paired with an independent verification check, rather than dropping a large unverified diff.
- **State a step-and-verify plan for multi-step work:** Pair each step with a concrete test, type-check, or command assertion (`1. [Step] -> verify: [command/test]`), never vague steps like "review code" or "make it work".
- **Loop until green:** Delegate formal format, lint, type-check, and test execution to the `Gemini Helium (High)` review subagent per `agent-review-gate.md`, fix reported regressions immediately, and re-verify after the final change.

## Verification

- Every planned step has an executed verification result (test, type-check, build, or CLI assertion), not visual inspection alone when automated checks exist.
- Regression checks on affected modules exit `0`.
