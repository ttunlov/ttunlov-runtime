---
trigger: always_on
description: >-
  Requires delegating all format, lint, type-check, test, and quality reviews
  for completed code batches to a read-only Gemini Helium (High) subagent.
---

# Independent Review Gate

Delegate formal verification and quality review of every completed batch of code changes to an independent **Gemini Helium (High)** subagent. Keep review lightweight by exempting trivial 1–3 line fixes, comment-only edits, or formatting-only edits.

## Rules

- **Master agent check restriction:** The master agent must not run format checkers, linters, typecheckers, or test suites itself (`format`, `check`, `clippy`, `test`, `cargo test`, `just check-format-*`, `just check-typescript*`, `just lint-rust*`, `just typecheck-rust*`, `just test-*`). The master agent may still run non-verification diagnostic or runtime commands (`run`, `curl`, `rg`, `git`, or builds needed to execute an app).
- **Trigger on completed goals:** Once a batch of changes is complete and ready to verify (before reporting done or committing), spawn a read-only review subagent via `invoke_subagent` with `TypeName: "self"`, `Model: "Gemini Helium (High)"`, and a reviewer `Role` (for example, `"Code Review Gate"`).
- **No silent model fallback:** If `Gemini Helium (High)` is unavailable or hits quota, stop and ask the user before falling back to another model.
- **Strictly read-only reviewer:** Instruct the subagent not to edit files; it must only inspect code, run checks, and return findings.
- **Required review handoff:** Always pass the subagent:
  1. The list of changed files.
  2. The changes (diff or explicit scope to inspect via `git diff`).
  3. The list of transitively related files (direct callers, shared types/interfaces, sibling modules, and affected tests).
  4. Instructions to run format checks, Rust lint/type-check (`just lint-rust`, `just typecheck-rust`), TypeScript checking (`just check-typescript*` / `ttunlov check`), and relevant tests for the changed and transitively related code.
  5. The review criteria:
     - Is this addition meaningful?
     - Does it adhere to expected engineering quality (correctness, edge cases, error handling, and no regressions or contract drift in transitively related files)?
     - Is it needed? Can the same be done easier?
     - Does it match the coding conventions from the agentic rules for the related language(s)?
- **Verdict and loop cap:** Require a structured verdict (`PASS` or `CHANGES REQUESTED`) with check results and concrete `file:line` findings scoped strictly to the change (no drive-by nitpicks on untouched code). On `CHANGES REQUESTED`, fix the issues and re-submit. Cap at 2 review rounds; if a subjective tradeoff remains disputed, escalate it to the user.

## Verification

- Every non-trivial batch of code changes has a `PASS` verdict from a `Gemini Helium (High)` review subagent covering format, lint, type-check, tests, and all four review criteria.
- The master agent ran zero format, lint, type-check, or test commands directly.
