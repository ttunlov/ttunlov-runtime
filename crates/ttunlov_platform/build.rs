//! Captures the Cargo `TARGET` triple at compile time for `ttunlov:platform/operating-system`.

use std::env;

fn main() {
    let target_triple = env::var("TARGET").unwrap_or_else(|_| "unknown".to_owned());
    println!("cargo:rustc-env=TTUNLOV_TARGET_TRIPLE={target_triple}");
    println!("cargo:rerun-if-env-changed=TARGET");
}
