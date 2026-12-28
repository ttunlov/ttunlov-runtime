---
trigger: always_on
description: >-
  Enforces minimal, traceable diffs that touch only lines directly required by
  the request and clean up only newly created orphans.
---

# Surgical Changes

Modify only lines directly required by the request. Keep diffs minimal, reviewable, and free of side effects.

## Rules

- **Leave adjacent code alone:** Do not rewrite neighboring logic, add unrequested validation, or reformat/clean up untouched comments, docstrings, or working code.
- **Match local style:** Follow the target file's existing naming, error style, and control-flow idioms instead of restyling untouched blocks.
- **Report, don't fix unrelated issues:** Mention pre-existing dead code or orthogonal bugs briefly in your reply rather than altering them silently.
- **Clean up only your own orphans:** Delete imports, variables, helpers, or parameters rendered unused by _your_ edit; leave pre-existing unused code intact unless dead-code cleanup was requested.

## Verification

- **Traceability Test:** Every added, removed, or modified hunk traces directly to the request (or an orphan your edit created); revert any unrelated hunk.
