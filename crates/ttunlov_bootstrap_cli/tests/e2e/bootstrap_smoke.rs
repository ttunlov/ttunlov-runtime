//! Minimal bootstrap smoke tests verifying Stage-2 CLI execution and `ttunlov test` runner exit codes.

use std::fs;
use std::process::Command;

use crate::common;

#[test]
fn stage2_cli_reports_version_and_runs_test_runner() {
    let ttunlov_bin = common::ttunlov_bin();
    let version_output = Command::new(ttunlov_bin)
        .arg("--version")
        .output()
        .expect("spawn ttunlov --version");
    assert!(
        version_output.status.success(),
        "ttunlov --version failed:\n{}",
        String::from_utf8_lossy(&version_output.stderr)
    );
    assert!(
        String::from_utf8_lossy(&version_output.stdout).contains("ttunlov"),
        "expected version banner, got: {}",
        String::from_utf8_lossy(&version_output.stdout)
    );

    let case_directory = common::fresh_case_dir("bootstrap", "test_runner_smoke");
    fs::write(
        case_directory.join("pass.test.ts"),
        r#"import { expect } from "ttunlov:test/expect";
import { test } from "ttunlov:test/runner";

test("passes basic assertion", () => {
  expect(1 + 1).toBe(2);
});
"#,
    )
    .expect("write pass.test.ts");

    let mut pass_command = Command::new(ttunlov_bin);
    pass_command
        .current_dir(&case_directory)
        .args(["test", "--no-cache"]);
    if let Some(template_directory) = common::host_template_directory() {
        pass_command
            .arg("--template-directory")
            .arg(template_directory);
    }
    let pass_output = pass_command
        .arg("pass.test.ts")
        .output()
        .expect("spawn ttunlov test pass.test.ts");
    assert!(
        pass_output.status.success(),
        "ttunlov test pass.test.ts failed:\nstdout:\n{}\nstderr:\n{}",
        String::from_utf8_lossy(&pass_output.stdout),
        String::from_utf8_lossy(&pass_output.stderr)
    );

    fs::write(
        case_directory.join("fail.test.ts"),
        r#"import { expect } from "ttunlov:test/expect";
import { test } from "ttunlov:test/runner";

test("fails basic assertion", () => {
  expect(1).toBe(2);
});
"#,
    )
    .expect("write fail.test.ts");

    let mut fail_command = Command::new(ttunlov_bin);
    fail_command
        .current_dir(&case_directory)
        .args(["test", "--no-cache"]);
    if let Some(template_directory) = common::host_template_directory() {
        fail_command
            .arg("--template-directory")
            .arg(template_directory);
    }
    let fail_output = fail_command
        .arg("fail.test.ts")
        .output()
        .expect("spawn ttunlov test fail.test.ts");
    assert!(
        !fail_output.status.success(),
        "expected failing test suite to exit non-zero"
    );

    let _ = fs::remove_dir_all(&case_directory);
}
