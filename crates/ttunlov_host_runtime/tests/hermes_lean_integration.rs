//! Lean Static Hermes automated integration test:
//! Compiles a handwritten JavaScript fixture with `shermes -O -lean -emit-c -exported-unit=app_unit`,
//! links against `libhermes_bridge.a` and `libhermes_lean.a`, verifies `TextEncoder`/`TextDecoder`,
//! and asserts `eval`, `Function("return 1")`, and `HermesInternal` are absent or disabled.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

const FIXTURE_JS: &str = r#"
globalThis.__boot = async function (__native, entryId) {
  delete globalThis.__boot;
  if (entryId !== 0) {
    throw new Error("unexpected entryId: " + String(entryId));
  }

  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const encoded = enc.encode("ttunlov-hello-🚀");
  const decoded = dec.decode(encoded);
  if (decoded !== "ttunlov-hello-🚀") {
    throw new Error("TextEncoder/TextDecoder round-trip mismatch: " + decoded);
  }

  let evalDisabled = false;
  try {
    eval("1 + 1");
  } catch (_err) {
    evalDisabled = true;
  }
  if (!evalDisabled) {
    throw new Error("eval must be disabled in lean profile");
  }

  let functionDisabled = false;
  try {
    Function("return 1")();
  } catch (_err) {
    functionDisabled = true;
  }
  if (!functionDisabled) {
    throw new Error("Function constructor must be disabled in lean profile");
  }

  if (typeof HermesInternal !== "undefined" || "HermesInternal" in globalThis) {
    throw new Error("HermesInternal must be absent from globalThis");
  }

  globalThis.__ttunlov_m1_ok = decoded;
};
"#;

const RUNNER_C: &str = r#"
#include <stdio.h>
#include "hermes_bridge.h"

extern SHUnit *sh_export_app_unit(void);

int main(void) {
  ttunlov_hermes_runtime_t *rt = ttunlov_hermes_runtime_create();
  if (!rt) {
    fprintf(stderr, "failed to create hermes runtime\n");
    return 1;
  }

  if (ttunlov_hermes_eval_sh_unit(rt, sh_export_app_unit) != TTUNLOV_BRIDGE_OK) {
    fprintf(stderr, "eval_sh_unit failed: %s\n", ttunlov_hermes_last_error(rt));
    ttunlov_hermes_runtime_destroy(rt);
    return 2;
  }

  if (ttunlov_hermes_call_boot(rt, 0) != TTUNLOV_BRIDGE_OK) {
    fprintf(stderr, "call_boot failed: %s\n", ttunlov_hermes_last_error(rt));
    ttunlov_hermes_runtime_destroy(rt);
    return 3;
  }

  char buf[128];
  size_t len = 0;
  if (ttunlov_hermes_get_global_string(rt, "__ttunlov_m1_ok", buf, sizeof(buf), &len)
      != TTUNLOV_BRIDGE_OK) {
    fprintf(stderr, "get_global_string failed: %s\n", ttunlov_hermes_last_error(rt));
    ttunlov_hermes_runtime_destroy(rt);
    return 4;
  }

  printf("%s\n", buf);
  ttunlov_hermes_runtime_destroy(rt);
  return 0;
}
"#;

fn workspace_hermes_dist() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join("native/hermes-bridge/dist")
}

fn compile_and_link_runner(
    dist_dir: &Path,
    app_unit_c: &Path,
    runner_c: &Path,
    work_dir: &Path,
) -> PathBuf {
    let include_dir = dist_dir.join("include");
    let lib_bridge = dist_dir.join("lib/libhermes_bridge.a");
    let lib_lean = dist_dir.join("lib/libhermes_lean.a");
    let app_unit_o = work_dir.join("app_unit.o");
    let runner_o = work_dir.join("runner.o");
    let runner_bin = work_dir.join("m1_runner");

    for (src, obj) in [(app_unit_c, &app_unit_o), (runner_c, &runner_o)] {
        let cc_out = Command::new("cc")
            .args([
                "-O2",
                "-DNDEBUG",
                "-ffunction-sections",
                "-fdata-sections",
                "-I",
            ])
            .arg(&include_dir)
            .arg("-c")
            .arg(src)
            .arg("-o")
            .arg(obj)
            .output()
            .expect("spawn cc");
        assert!(
            cc_out.status.success(),
            "cc failed on {}: {}",
            src.display(),
            String::from_utf8_lossy(&cc_out.stderr)
        );
    }

    let runtimes_dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join("templates/linux/x86-64/lib");
    let libcxx = runtimes_dir.join("libc++.a");
    let libcxxabi = runtimes_dir.join("libc++abi.a");
    let libunwind = runtimes_dir.join("libunwind.a");
    assert!(libcxx.is_file(), "missing libc++.a at {}", libcxx.display());

    let mut link_cmd = Command::new("cc");
    link_cmd
        .arg("-Wl,--gc-sections")
        .arg(&app_unit_o)
        .arg(&runner_o)
        .arg("-Wl,--start-group")
        .arg(&lib_bridge)
        .arg(&lib_lean);
    for runtime_archive in [&libcxx, &libcxxabi, &libunwind] {
        if runtime_archive.is_file() {
            link_cmd.arg(runtime_archive);
        }
    }
    let link_out = link_cmd
        .arg("-Wl,--end-group")
        .args(["-lpthread", "-lm", "-ldl", "-lrt", "-o"])
        .arg(&runner_bin)
        .output()
        .expect("spawn cc linker");
    assert!(
        link_out.status.success(),
        "cc link failed: {}",
        String::from_utf8_lossy(&link_out.stderr)
    );

    runner_bin
}

#[test]
fn shermes_lean_fixture_verifies_text_encoding_and_disabled_dynamic_eval() {
    let dist_dir = workspace_hermes_dist();
    let shermes = dist_dir.join("bin/shermes");

    assert!(
        shermes.is_file(),
        "missing shermes at {} (build the Hermes bridge first)",
        shermes.display()
    );
    assert!(dist_dir.join("lib/libhermes_bridge.a").is_file());
    assert!(dist_dir.join("lib/libhermes_lean.a").is_file());

    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock after epoch")
        .as_nanos();
    let work_dir = std::env::temp_dir().join(format!("ttunlov_m1_integration_{stamp}"));
    fs::create_dir_all(&work_dir).expect("create integration temp dir");

    let fixture_js = work_dir.join("fixture.js");
    let app_unit_c = work_dir.join("app_unit.c");
    let runner_c = work_dir.join("runner.c");

    fs::write(&fixture_js, FIXTURE_JS).expect("write fixture.js");
    fs::write(&runner_c, RUNNER_C).expect("write runner.c");

    let shermes_out = Command::new(&shermes)
        .args(["-O", "-lean", "-emit-c", "-exported-unit=app_unit", "-o"])
        .arg(&app_unit_c)
        .arg(&fixture_js)
        .output()
        .expect("spawn shermes");
    assert!(
        shermes_out.status.success(),
        "shermes failed: {}",
        String::from_utf8_lossy(&shermes_out.stderr)
    );

    let runner_bin = compile_and_link_runner(&dist_dir, &app_unit_c, &runner_c, &work_dir);

    let run_out = Command::new(&runner_bin)
        .output()
        .expect("execute m1_runner");
    assert!(
        run_out.status.success(),
        "m1_runner failed (status {:?}): {}",
        run_out.status.code(),
        String::from_utf8_lossy(&run_out.stderr)
    );
    assert_eq!(
        String::from_utf8_lossy(&run_out.stdout).trim(),
        "ttunlov-hello-🚀"
    );

    let _ = fs::remove_dir_all(&work_dir);
}
