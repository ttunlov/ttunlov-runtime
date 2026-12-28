//! Native child process execution and host stdio streaming RPCs for `ttunlov:io/shell`.
//!
//! Spawns executables directly via [`tokio::process::Command`] without invoking a shell,
//! inherits `ttunlov:platform/environment` overrides by default, streams `stdin`/`stdout`/`stderr`
//! over pull-driven binary RPCs, and pushes completion events via [`JsEventQueue`].

use std::collections::BTreeMap;
use std::io::IsTerminal;
use std::process::Stdio;
use std::sync::{Arc, OnceLock};

use serde::Deserialize;
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::{ChildStdin, ChildStdout, Command};
use tokio::sync::Mutex as AsyncMutex;
use ttunlov_host_runtime::event_loop::{ActiveHandleGuard, acquire_tokio_handle_and_guard};
use ttunlov_interop::{
    BinaryRpcResult, HandleTable, InteropError, JsEventQueue, JsWakeNotifier, RpcRequest,
    RpcResult, current_js_wake_notifier, define_host_channel, encode_hexadecimal,
};
use ttunlov_platform::global_environment_snapshot;

const READ_BUFFER_CAPACITY_BYTES: usize = 65_536;
const WAKE_CALLBACK_NAME: &str = "__dispatch_io_shell_event";

struct ChildProcessEntry {
    pid: Option<u32>,
    stdin: Option<Arc<AsyncMutex<Option<ChildStdin>>>>,
    stdout: Option<Arc<AsyncMutex<ChildStdout>>>,
    stderr: Option<Arc<AsyncMutex<tokio::process::ChildStderr>>>,
    keep_alive_guard: Arc<std::sync::Mutex<Option<ActiveHandleGuard>>>,
}

static EVENT_QUEUE: JsEventQueue = JsEventQueue::new(WAKE_CALLBACK_NAME);
static CHILDREN: OnceLock<HandleTable<ChildProcessEntry>> = OnceLock::new();
static HOST_STDIN_LOCK: OnceLock<Arc<AsyncMutex<tokio::io::Stdin>>> = OnceLock::new();

fn children_table() -> &'static HandleTable<ChildProcessEntry> {
    CHILDREN.get_or_init(HandleTable::new)
}

fn host_stdin() -> &'static Arc<AsyncMutex<tokio::io::Stdin>> {
    HOST_STDIN_LOCK.get_or_init(|| Arc::new(AsyncMutex::new(tokio::io::stdin())))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SpawnPayload {
    command: String,
    #[serde(default)]
    arguments: Vec<String>,
    working_directory: Option<String>,
    #[serde(default)]
    environment: BTreeMap<String, Option<String>>,
    #[serde(default)]
    clear_environment: bool,
    #[serde(default = "default_inherit")]
    stdin: String,
    #[serde(default = "default_inherit")]
    stdout: String,
    #[serde(default = "default_inherit")]
    stderr: String,
}

fn default_inherit() -> String {
    "inherit".to_owned()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadChildStreamPayload {
    child_id: u64,
    stream: String,
    request_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WriteChildStdinPayload {
    child_id: u64,
    request_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WriteHostStdioPayload {
    stream: String,
    request_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadHostStdinPayload {
    request_id: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct KillChildPayload {
    child_id: u64,
    signal: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChildIdPayload {
    child_id: u64,
}

fn parse_stdio_mode(raw: &str, field_name: &str) -> Result<Stdio, InteropError> {
    match raw {
        "inherit" => Ok(Stdio::inherit()),
        "pipe" => Ok(Stdio::piped()),
        "null" => Ok(Stdio::null()),
        other => Err(InteropError::type_error(format!(
            "Invalid stdio mode '{other}' for '{field_name}'"
        ))),
    }
}

fn emit_event(wake_notifier: Option<&JsWakeNotifier>, payload: &Value) {
    EVENT_QUEUE.push_serialized(wake_notifier, payload.to_string(), 0);
}

#[cfg(unix)]
const SIGNALS: &[(&str, libc::c_int)] = &[
    ("SIGINT", libc::SIGINT),
    ("SIGTERM", libc::SIGTERM),
    ("SIGKILL", libc::SIGKILL),
    ("SIGHUP", libc::SIGHUP),
    ("SIGQUIT", libc::SIGQUIT),
    ("SIGABRT", libc::SIGABRT),
    ("SIGALRM", libc::SIGALRM),
    ("SIGPIPE", libc::SIGPIPE),
    ("SIGUSR1", libc::SIGUSR1),
    ("SIGUSR2", libc::SIGUSR2),
    ("SIGSEGV", libc::SIGSEGV),
    ("SIGBUS", libc::SIGBUS),
    ("SIGILL", libc::SIGILL),
];

#[cfg(unix)]
fn signal_number_from_name(name: &str) -> Result<libc::c_int, InteropError> {
    if name == "SIGBREAK" {
        return Err(InteropError::new(
            "UnsupportedPlatformError",
            "SIGBREAK is only supported on Windows",
        ));
    }
    SIGNALS
        .iter()
        .find(|(signal_name, _)| *signal_name == name)
        .map(|(_, signal_number)| *signal_number)
        .ok_or_else(|| InteropError::type_error(format!("Unknown signal '{name}'")))
}

#[cfg(unix)]
fn signal_name_from_number(signal: i32) -> Option<&'static str> {
    SIGNALS
        .iter()
        .find(|(_, signal_number)| *signal_number == signal)
        .map(|(signal_name, _)| *signal_name)
}

#[cfg(unix)]
fn send_signal_to_pid(pid: u32, signal_name: Option<&str>) -> Result<(), InteropError> {
    let raw_pid = libc::pid_t::try_from(pid)
        .map_err(|_| InteropError::new("ShellError", "Child process ID out of range"))?;
    let signal_number = match signal_name {
        Some(name) => signal_number_from_name(name)?,
        None => libc::SIGTERM,
    };
    // SAFETY: `raw_pid` is a positive PID owned by a spawned child process and `signal_number` is validated.
    let result = unsafe { libc::kill(raw_pid, signal_number) };
    if result == 0 {
        return Ok(());
    }
    let os_error = std::io::Error::last_os_error();
    if os_error.raw_os_error() == Some(libc::ESRCH) {
        return Ok(());
    }
    Err(InteropError::new(
        "ShellError",
        format!("Failed to signal process {pid}: {os_error}"),
    ))
}

#[cfg(not(unix))]
fn send_signal_to_pid(_pid: u32, _signal_name: Option<&str>) -> Result<(), InteropError> {
    Err(InteropError::new(
        "UnsupportedPlatformError",
        "kill() is not supported on this platform",
    ))
}

fn handle_is_tty(request: &RpcRequest<'_>) -> RpcResult {
    let stream_name = request.str("stream")?;
    let is_tty = match stream_name {
        "stdin" => std::io::stdin().is_terminal(),
        "stdout" => std::io::stdout().is_terminal(),
        "stderr" => std::io::stderr().is_terminal(),
        other => {
            return Err(InteropError::type_error(format!(
                "Invalid stdio stream '{other}': expected 'stdin', 'stdout', or 'stderr'"
            )));
        }
    };
    Ok(json!({ "isTTY": is_tty }))
}

fn build_spawn_command(parsed: &SpawnPayload) -> Result<Command, InteropError> {
    if parsed.command.is_empty() {
        return Err(InteropError::new("ShellError", "Command must not be empty"));
    }
    let stdin_mode = parse_stdio_mode(&parsed.stdin, "stdin")?;
    let stdout_mode = parse_stdio_mode(&parsed.stdout, "stdout")?;
    let stderr_mode = parse_stdio_mode(&parsed.stderr, "stderr")?;

    let mut command = Command::new(&parsed.command);
    command.args(&parsed.arguments);
    if let Some(directory) = &parsed.working_directory {
        command.current_dir(directory);
    }

    command.env_clear();
    if !parsed.clear_environment {
        command.envs(global_environment_snapshot());
    }
    for (variable_name, maybe_value) in &parsed.environment {
        match maybe_value {
            Some(variable_value) => {
                command.env(variable_name, variable_value);
            }
            None => {
                command.env_remove(variable_name);
            }
        }
    }

    command.stdin(stdin_mode);
    command.stdout(stdout_mode);
    command.stderr(stderr_mode);
    Ok(command)
}

fn handle_spawn(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: SpawnPayload = request.into_deserialize()?;
    let mut command = build_spawn_command(&parsed)?;

    let (tokio_handle, keep_alive_guard) = acquire_tokio_handle_and_guard();
    let wake_notifier = current_js_wake_notifier();

    let mut child = {
        let _runtime_guard = tokio_handle.enter();
        command.spawn().map_err(|error| {
            InteropError::new(
                "ShellError",
                format!("Failed to spawn '{}': {error}", parsed.command),
            )
        })?
    };

    let pid = child.id();
    let has_stdin = child.stdin.is_some();
    let has_stdout = child.stdout.is_some();
    let has_stderr = child.stderr.is_some();

    let stdin_slot = child
        .stdin
        .take()
        .map(|handle| Arc::new(AsyncMutex::new(Some(handle))));
    let stdout_slot = child
        .stdout
        .take()
        .map(|handle| Arc::new(AsyncMutex::new(handle)));
    let stderr_slot = child
        .stderr
        .take()
        .map(|handle| Arc::new(AsyncMutex::new(handle)));
    let guard_slot = Arc::new(std::sync::Mutex::new(keep_alive_guard));

    let child_id = children_table().insert(ChildProcessEntry {
        pid,
        stdin: stdin_slot,
        stdout: stdout_slot,
        stderr: stderr_slot,
        keep_alive_guard: Arc::clone(&guard_slot),
    });

    tokio_handle.spawn(async move {
        let wait_result = child.wait().await;
        if let Ok(mut guard) = guard_slot.lock() {
            let _ = guard.take();
        }
        match wait_result {
            Ok(exit_status) => {
                let code = exit_status.code();
                #[cfg(unix)]
                let signal = {
                    use std::os::unix::process::ExitStatusExt;
                    exit_status.signal().and_then(signal_name_from_number)
                };
                #[cfg(not(unix))]
                let signal: Option<&'static str> = None;

                emit_event(
                    wake_notifier.as_ref(),
                    &json!({
                        "type": "child_exit",
                        "childId": child_id,
                        "success": exit_status.success(),
                        "code": code,
                        "signal": signal,
                    }),
                );
            }
            Err(error) => {
                emit_event(
                    wake_notifier.as_ref(),
                    &json!({
                        "type": "child_exit_error",
                        "childId": child_id,
                        "error": error.to_string(),
                    }),
                );
            }
        }
    });

    Ok(json!({
        "childId": child_id,
        "pid": pid.unwrap_or(0),
        "hasStdin": has_stdin,
        "hasStdout": has_stdout,
        "hasStderr": has_stderr,
    }))
}

fn spawn_async_stream_read<R>(
    tokio_handle: &tokio::runtime::Handle,
    reader: Arc<AsyncMutex<R>>,
    wake_notifier: Option<JsWakeNotifier>,
    request_id: u64,
) where
    R: tokio::io::AsyncRead + Unpin + Send + 'static,
{
    tokio_handle.spawn(async move {
        let mut buffer = vec![0_u8; READ_BUFFER_CAPACITY_BYTES];
        let mut guard = reader.lock().await;
        match guard.read(&mut buffer).await {
            Ok(0) => emit_event(
                wake_notifier.as_ref(),
                &json!({
                    "type": "read_result",
                    "requestId": request_id,
                    "done": true,
                }),
            ),
            Ok(count) => emit_event(
                wake_notifier.as_ref(),
                &json!({
                    "type": "read_result",
                    "requestId": request_id,
                    "done": false,
                    "hex": encode_hexadecimal(&buffer[..count]),
                }),
            ),
            Err(error) => emit_event(
                wake_notifier.as_ref(),
                &json!({
                    "type": "read_result",
                    "requestId": request_id,
                    "error": error.to_string(),
                }),
            ),
        }
    });
}

fn handle_read_child_stream(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: ReadChildStreamPayload = request.into_deserialize()?;
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, _guard) = acquire_tokio_handle_and_guard();
    let request_id = parsed.request_id;

    match parsed.stream.as_str() {
        "stdout" => {
            let reader = children_table()
                .with_entry(parsed.child_id, |entry| entry.stdout.clone())
                .flatten()
                .ok_or_else(|| {
                    InteropError::new("ShellError", "Child process stdout is not piped or closed")
                })?;
            spawn_async_stream_read(&tokio_handle, reader, wake_notifier, request_id);
            Ok(json!({}))
        }
        "stderr" => {
            let reader = children_table()
                .with_entry(parsed.child_id, |entry| entry.stderr.clone())
                .flatten()
                .ok_or_else(|| {
                    InteropError::new("ShellError", "Child process stderr is not piped or closed")
                })?;
            spawn_async_stream_read(&tokio_handle, reader, wake_notifier, request_id);
            Ok(json!({}))
        }
        other => Err(InteropError::type_error(format!(
            "Invalid child stream '{other}': expected 'stdout' or 'stderr'"
        ))),
    }
}

fn handle_close_child_stdin(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: WriteChildStdinPayload = request.into_deserialize()?;
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, _guard) = acquire_tokio_handle_and_guard();
    let request_id = parsed.request_id;
    let stdin_slot = children_table()
        .with_entry(parsed.child_id, |entry| entry.stdin.clone())
        .flatten();

    tokio_handle.spawn(async move {
        if let Some(slot) = stdin_slot {
            let mut guard = slot.lock().await;
            if let Some(mut handle) = guard.take() {
                let _ = handle.shutdown().await;
            }
        }
        emit_event(
            wake_notifier.as_ref(),
            &json!({
                "type": "write_result",
                "requestId": request_id,
            }),
        );
    });
    Ok(json!({}))
}

fn handle_read_host_stdin(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: ReadHostStdinPayload = request.into_deserialize()?;
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, _guard) = acquire_tokio_handle_and_guard();
    let stdin_reader = Arc::clone(host_stdin());
    spawn_async_stream_read(
        &tokio_handle,
        stdin_reader,
        wake_notifier,
        parsed.request_id,
    );
    Ok(json!({}))
}

fn handle_kill_child(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: KillChildPayload = request.into_deserialize()?;
    let pid = children_table()
        .with_entry(parsed.child_id, |entry| entry.pid)
        .flatten();
    if let Some(child_pid) = pid {
        send_signal_to_pid(child_pid, parsed.signal.as_deref())?;
    }
    Ok(json!({}))
}

fn handle_dispose_child(request: &mut RpcRequest<'_>) -> RpcResult {
    let parsed: ChildIdPayload = request.into_deserialize()?;
    if let Some(entry) = children_table().remove(parsed.child_id) {
        if let Ok(mut guard) = entry.keep_alive_guard.lock() {
            let _ = guard.take();
        }
        if let Some(child_pid) = entry.pid {
            let _ = send_signal_to_pid(child_pid, None);
        }
    }
    Ok(json!({}))
}

async fn write_and_flush<W: tokio::io::AsyncWrite + Unpin>(
    writer: &mut W,
    bytes: &[u8],
) -> std::io::Result<()> {
    writer.write_all(bytes).await?;
    writer.flush().await
}

fn handle_io_shell_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    match request.operation {
        "is_tty" => handle_is_tty(request),
        "spawn" => handle_spawn(request),
        "read_child_stream" => handle_read_child_stream(request),
        "close_child_stdin" => handle_close_child_stdin(request),
        "read_host_stdin" => handle_read_host_stdin(request),
        "kill_child" => handle_kill_child(request),
        "dispose_child" => handle_dispose_child(request),
        unknown => Err(InteropError::type_error(format!(
            "Unknown io_shell operation '{unknown}'"
        ))),
    }
}

fn handle_io_shell_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    let wake_notifier = current_js_wake_notifier();
    let (tokio_handle, _guard) = acquire_tokio_handle_and_guard();
    let bytes = request.bytes.to_vec();

    match request.operation {
        "write_child_stdin" => {
            let parsed: WriteChildStdinPayload = request.into_deserialize()?;
            let request_id = parsed.request_id;
            let stdin_slot = children_table()
                .with_entry(parsed.child_id, |entry| entry.stdin.clone())
                .flatten()
                .ok_or_else(|| {
                    InteropError::new("ShellError", "Child process stdin is not piped or closed")
                })?;

            tokio_handle.spawn(async move {
                let mut guard = stdin_slot.lock().await;
                let write_outcome = match guard.as_mut() {
                    Some(handle) => write_and_flush(handle, &bytes)
                        .await
                        .map_err(|error| error.to_string()),
                    None => Err("Child process stdin is already closed".to_owned()),
                };
                match write_outcome {
                    Ok(()) => emit_event(
                        wake_notifier.as_ref(),
                        &json!({ "type": "write_result", "requestId": request_id }),
                    ),
                    Err(error) => emit_event(
                        wake_notifier.as_ref(),
                        &json!({ "type": "write_result", "requestId": request_id, "error": error }),
                    ),
                }
            });
            Ok(Vec::new())
        }
        "write_host_stdio" => {
            let parsed: WriteHostStdioPayload = request.into_deserialize()?;
            let request_id = parsed.request_id;
            let is_stderr = match parsed.stream.as_str() {
                "stdout" => false,
                "stderr" => true,
                other => {
                    return Err(InteropError::type_error(format!(
                        "Invalid writable stdio stream '{other}': expected 'stdout' or 'stderr'"
                    )));
                }
            };
            tokio_handle.spawn(async move {
                let write_outcome = if is_stderr {
                    let mut handle = tokio::io::stderr();
                    write_and_flush(&mut handle, &bytes).await
                } else {
                    let mut handle = tokio::io::stdout();
                    write_and_flush(&mut handle, &bytes).await
                };
                match write_outcome {
                    Ok(()) => emit_event(
                        wake_notifier.as_ref(),
                        &json!({ "type": "write_result", "requestId": request_id }),
                    ),
                    Err(error) => emit_event(
                        wake_notifier.as_ref(),
                        &json!({
                            "type": "write_result",
                            "requestId": request_id,
                            "error": error.to_string(),
                        }),
                    ),
                }
            });
            Ok(Vec::new())
        }
        unknown => Err(InteropError::type_error(format!(
            "Unknown io_shell binary operation '{unknown}'"
        ))),
    }
}

define_host_channel! {
    register_fn = ttunlov_register_io_shell,
    binding_name = c"io_shell_call",
    handler = handle_io_shell_rpc,
    binary_binding_name = c"io_shell_binary_call",
    binary_handler = handle_io_shell_binary_rpc,
    event_queue = &EVENT_QUEUE,
}

#[cfg(test)]
mod tests;
