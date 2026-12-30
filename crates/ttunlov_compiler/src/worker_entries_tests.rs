use super::discover_static_worker_calls;

#[test]
fn discovers_valid_static_spawn_and_fork_calls() {
    let source = "\
import { fork } from \"ttunlov:concurrency/processes\";
import { spawn } from \"ttunlov:concurrency/threads\";
const a = spawn(new URL(\"./worker_a.ts\", import.meta.url));
const b = fork(new URL(\"./worker_b.ts\", import.meta.url));
void a; void b;
";
    let calls = discover_static_worker_calls(source, false).expect("valid calls");
    assert_eq!(calls.len(), 2);
    assert_eq!(calls[0].callee_name, "spawn");
    assert_eq!(calls[0].specifier, "./worker_a.ts");
    assert_eq!(calls[1].callee_name, "fork");
    assert_eq!(calls[1].specifier, "./worker_b.ts");
}

#[test]
fn rejects_dynamic_and_remote_worker_urls() {
    let dynamic_source = "\
import { spawn } from \"ttunlov:concurrency/threads\";
const target = \"./worker.ts\";
spawn(new URL(target, import.meta.url));
";
    assert!(discover_static_worker_calls(dynamic_source, false).is_err());

    let remote_source = "\
import { fork } from \"ttunlov:concurrency/processes\";
fork(new URL(\"https://example.com/worker.ts\", import.meta.url));
";
    assert!(discover_static_worker_calls(remote_source, false).is_err());
}

#[test]
fn ignores_spawn_imported_from_io_shell() {
    let shell_source = "\
import { spawn } from \"ttunlov:io/shell\";
const child = spawn(\"echo\", { arguments: [\"hello\"] });
void child;
";
    let calls = discover_static_worker_calls(shell_source, false).expect("shell spawn allowed");
    assert_eq!(calls, []);
}
