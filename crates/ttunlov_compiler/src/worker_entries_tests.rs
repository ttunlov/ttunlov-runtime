use super::{WorkerCallKind, discover_static_worker_calls};

#[test]
fn discovers_valid_static_spawn_and_fork_calls() {
    let source = "\
import { forkModule } from \"ttunlov:concurrency/processes\";
import { spawnModule } from \"ttunlov:concurrency/threads\";
const a = spawnModule(new URL(\"./worker_a.ts\", import.meta.url));
const b = forkModule(new URL(\"./worker_b.ts\", import.meta.url));
void a; void b;
";
    let calls = discover_static_worker_calls(source, false).expect("valid calls");
    assert_eq!(calls.len(), 2);
    assert_eq!(calls[0].callee_name, "spawnModule");
    assert_eq!(
        calls[0].kind,
        WorkerCallKind::Module {
            specifier: "./worker_a.ts".to_owned()
        }
    );
    assert_eq!(calls[1].callee_name, "forkModule");
    assert_eq!(
        calls[1].kind,
        WorkerCallKind::Module {
            specifier: "./worker_b.ts".to_owned()
        }
    );
}

#[test]
fn rejects_dynamic_and_remote_worker_urls() {
    let dynamic_source = "\
import { spawnModule } from \"ttunlov:concurrency/threads\";
const target = \"./worker.ts\";
spawnModule(new URL(target, import.meta.url));
";
    assert!(discover_static_worker_calls(dynamic_source, false).is_err());

    let remote_source = "\
import { forkModule } from \"ttunlov:concurrency/processes\";
forkModule(new URL(\"https://example.com/worker.ts\", import.meta.url));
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

#[test]
fn extracts_inline_spawn_and_fork_functions_with_only_referenced_imports() {
    let source = "\
import { forkFunction } from \"ttunlov:concurrency/processes\";
import { spawnFunction } from \"ttunlov:concurrency/threads\";
import { onMessage, postMessage } from \"ttunlov:concurrency/workers\";
import { createWindow } from \"ttunlov:app/window\";
import { helper } from \"./helper.ts\";

void createWindow;
const threadWorker = spawnFunction(() => {
  onMessage((value: unknown) => {
    postMessage(helper(value as number));
  });
});
const processWorker = forkFunction(async function () {
  onMessage((value: unknown) => {
    postMessage(value);
  });
});
void threadWorker; void processWorker;
";
    let calls = discover_static_worker_calls(source, false).expect("valid function workers");
    assert_eq!(calls.len(), 2);
    assert_eq!(calls[0].callee_name, "spawnFunction");
    match &calls[0].kind {
        WorkerCallKind::Function {
            synthetic_source, ..
        } => {
            assert!(
                synthetic_source
                    .contains("import { onMessage } from \"ttunlov:concurrency/workers\";")
            );
            assert!(
                synthetic_source
                    .contains("import { postMessage } from \"ttunlov:concurrency/workers\";")
            );
            assert!(synthetic_source.contains("import { helper } from \"./helper.ts\";"));
            assert!(!synthetic_source.contains("createWindow"));
            assert!(synthetic_source.contains("await __ttunlov_worker_entry();"));
        }
        WorkerCallKind::Module { .. } => panic!("expected Function worker kind"),
    }
    assert_eq!(calls[1].callee_name, "forkFunction");
    match &calls[1].kind {
        WorkerCallKind::Function {
            synthetic_source, ..
        } => {
            assert!(
                synthetic_source
                    .contains("import { onMessage } from \"ttunlov:concurrency/workers\";")
            );
            assert!(!synthetic_source.contains("./helper.ts"));
        }
        WorkerCallKind::Module { .. } => panic!("expected Function worker kind"),
    }
}

#[test]
fn rejects_lexical_captures_outer_this_parameters_and_non_inline_functions() {
    let capture_source = "\
import { spawnFunction } from \"ttunlov:concurrency/threads\";
const factor = 2;
spawnFunction(() => {
  console.log(factor);
});
";
    let capture_error = discover_static_worker_calls(capture_source, false)
        .expect_err("lexical capture should fail");
    assert!(
        capture_error
            .message
            .contains("cannot capture lexical binding `factor`")
    );

    let this_source = "\
import { spawnFunction } from \"ttunlov:concurrency/threads\";
class Runner {
  run() {
    spawnFunction(() => {
      console.log(this);
    });
  }
}
void Runner;
";
    let this_error =
        discover_static_worker_calls(this_source, false).expect_err("outer this should fail");
    assert!(this_error.message.contains("cannot capture outer `this`"));

    let params_source = "\
import { forkFunction } from \"ttunlov:concurrency/processes\";
forkFunction((x: number) => { console.log(x); });
";
    let params_error =
        discover_static_worker_calls(params_source, false).expect_err("parameters should fail");
    assert!(params_error.message.contains("must take no parameters"));

    let non_inline_source = "\
import { spawnFunction } from \"ttunlov:concurrency/threads\";
function workerMain() {}
spawnFunction(workerMain);
";
    let non_inline_error = discover_static_worker_calls(non_inline_source, false)
        .expect_err("non-inline reference should fail");
    assert!(
        non_inline_error
            .message
            .contains("inline function expression or arrow function")
    );
}
