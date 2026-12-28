//! Consolidated native binary inspection & bootstrap smoke tests for `ttunlov`.
//! Runtime stdlib and CLI test suites live in colocated `stdlib/**/*.test.ts` and `cli/**/*.test.ts`
//! and are executed via `ttunlov test` (`just test-stdlib` and `just test-cli`).
mod common;

mod e2e {
    mod bootstrap_smoke;
    mod capability_stripping;
}
