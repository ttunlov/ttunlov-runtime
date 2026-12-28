#ifndef TTUNLOV_HERMES_BRIDGE_H
#define TTUNLOV_HERMES_BRIDGE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/** Opaque handle owning a single-threaded Static Hermes runtime instance. */
typedef struct ttunlov_hermes_runtime ttunlov_hermes_runtime_t;

/** Opaque handle backing the private `__native` JSI object passed to `__boot`.
 */
typedef struct ttunlov_native_registry ttunlov_native_registry_t;

/** Forward declaration of Static Hermes compiled translation unit metadata. */
typedef struct SHUnit SHUnit;

/** Factory signature emitted by `shermes -emit-c -exported-unit=<name>`. */
typedef SHUnit *(*ttunlov_sh_unit_creator_fn)(void);

/** Status codes returned by the `libhermes_bridge.a` C ABI. */
typedef enum ttunlov_bridge_status {
  TTUNLOV_BRIDGE_OK = 0,
  TTUNLOV_BRIDGE_ERR_INVALID_ARG = 1,
  TTUNLOV_BRIDGE_ERR_THREAD_AFFINITY = 2,
  TTUNLOV_BRIDGE_ERR_JS_EXCEPTION = 3,
  TTUNLOV_BRIDGE_ERR_MISSING_BOOT = 4,
  TTUNLOV_BRIDGE_ERR_MISSING_PROPERTY = 5,
  TTUNLOV_BRIDGE_ERR_TYPE_MISMATCH = 6,
  TTUNLOV_BRIDGE_ERR_BUFFER_TOO_SMALL = 7,
  TTUNLOV_BRIDGE_ERR_INTERNAL = 8,
} ttunlov_bridge_status_t;

/**
 * Host callback receiving variadic UTF-8 string arguments from JavaScript.
 *
 * Each `argument_pointers[argument_index]` points to
 * `argument_byte_lengths[argument_index]` nul-terminated UTF-8 bytes valid
 * strictly for the duration of the synchronous callback frame.
 */
typedef void (*ttunlov_host_fn_strings_v1)(void *callback_context,
                                           const char *const *argument_pointers,
                                           const size_t *argument_byte_lengths,
                                           size_t argument_count);

/**
 * Zero-copy synchronous host callback borrowing a read-only `ArrayBuffer` or
 * `TypedArray` byte slice directly from `jsi::ArrayBuffer::data` for the
 * duration of the native stack frame (Architecture ADR 12).
 *
 * Returns `0` on success or a non-zero error code (which throws a JS `Error`).
 */
typedef int32_t (*ttunlov_host_fn_bytes_v1)(void *callback_context,
                                            const uint8_t *buffer_pointer,
                                            size_t buffer_byte_length);

/**
 * Zero-copy synchronous host callback borrowing a mutable `ArrayBuffer` or
 * `TypedArray` byte slice directly from `jsi::ArrayBuffer::data` for the
 * duration of the native stack frame (Architecture ADR 12).
 *
 * Returns `0` on success or a non-zero error code (which throws a JS `Error`).
 */
typedef int32_t (*ttunlov_host_fn_bytes_mut_v1)(void *callback_context,
                                                uint8_t *buffer_pointer,
                                                size_t buffer_byte_length);

/**
 * Status codes returned by synchronous string-returning host RPC callbacks
 * (`ttunlov_host_fn_string_rpc_v1`), mapping directly to JavaScript return
 * values or typed JavaScript exception constructors.
 */
typedef enum ttunlov_rpc_status {
  TTUNLOV_RPC_OK = 0,
  TTUNLOV_RPC_ERR_ERROR = 1,
  TTUNLOV_RPC_ERR_TYPE_ERROR = 2,
  TTUNLOV_RPC_ERR_RANGE_ERROR = 3,
} ttunlov_rpc_status_t;

/**
 * Optional destructor invoked by the bridge after copying a UTF-8 string
 * returned by `ttunlov_host_fn_string_rpc_v1` into the JavaScript heap.
 */
typedef void (*ttunlov_rpc_free_fn)(void *deallocator_context,
                                    char *buffer_pointer,
                                    size_t buffer_byte_length);

/**
 * Synchronous host RPC callback receiving variadic UTF-8 string arguments from
 * JavaScript and returning a UTF-8 string (or typed error message) via
 * output parameters.
 *
 * - On `TTUNLOV_RPC_OK`, JavaScript receives a string decoded from
 *   `(*output_pointer, *output_byte_length)`.
 * - On error statuses, JavaScript throws `Error`, `TypeError`, or `RangeError`.
 * - If `*output_deallocator` and `*output_pointer` are non-null, the bridge
 *   invokes `*output_deallocator` before returning or throwing.
 */
typedef ttunlov_rpc_status_t (*ttunlov_host_fn_string_rpc_v1)(
    void *callback_context, const char *const *argument_pointers,
    const size_t *argument_byte_lengths, size_t argument_count,
    char **output_pointer, size_t *output_byte_length,
    ttunlov_rpc_free_fn *output_deallocator, void **output_deallocator_context);

/**
 * Synchronous host RPC callback receiving an operation name, a UTF-8 JSON
 * metadata string, and an optional zero-copy read-only `ArrayBuffer` /
 * `ArrayBufferView` byte slice, and returning raw output bytes as an
 * `ArrayBuffer` (or throwing a typed `Error`, `TypeError`, or `RangeError`).
 *
 * JavaScript call signature:
 *   `__native.<property_name>(operation, metaJson, inputBytes?) -> ArrayBuffer`
 */
typedef ttunlov_rpc_status_t (*ttunlov_host_fn_binary_rpc_v1)(
    void *callback_context, const char *operation_utf8,
    size_t operation_byte_length, const char *meta_json_utf8,
    size_t meta_json_byte_length, const uint8_t *input_pointer,
    size_t input_byte_length, uint8_t **output_pointer,
    size_t *output_byte_length, ttunlov_rpc_free_fn *output_deallocator,
    void **output_deallocator_context);

/**
 * Synchronous host callback receiving `argument_count` unsigned 64-bit numeric
 * arguments from JavaScript (such as timer identifiers or millisecond delays)
 * and returning an unsigned 64-bit result.
 */
typedef uint64_t (*ttunlov_host_fn_u64_v1)(void *callback_context,
                                           const uint64_t *arguments,
                                           size_t argument_count);

/**
 * Callback invoked on the owning JavaScript thread when
 * `globalThis.__boot(__native, entry_identifier)` settles (synchronously,
 * during initial microtask draining, or after later macrotasks).
 *
 * - When `is_rejected` is `false`, `error_message_utf8` is null and
 *   `error_byte_length` is `0`.
 * - When `is_rejected` is `true`, `error_message_utf8` holds the UTF-8 error
 *   message or stack trace.
 */
typedef void (*ttunlov_boot_settled_fn)(void *callback_context,
                                        bool is_rejected,
                                        const char *error_message_utf8,
                                        size_t error_byte_length);

/**
 * Instantiates a single-threaded `HermesRuntime` bound to the calling OS
 * thread, selectively installing `TextEncoder` and `TextDecoder`, wiring
 * unhandled Promise rejection tracking, and removing `HermesInternal`,
 * `Worker`, `Dummy`, and `ContribDummy` from `globalThis`.
 *
 * Returns null on allocation or initialization failure.
 */
ttunlov_hermes_runtime_t *ttunlov_hermes_runtime_create(void);

/**
 * Destroys a runtime previously created by `ttunlov_hermes_runtime_create`.
 * Must be called on the same OS thread that created the runtime.
 */
void ttunlov_hermes_runtime_destroy(ttunlov_hermes_runtime_t *runtime_handle);

/**
 * Returns a nul-terminated diagnostic string for the most recent error on
 * `runtime_handle`, or an empty string if no error has occurred. Valid until
 * the next bridge call on `runtime_handle` or until it is destroyed.
 */
const char *
ttunlov_hermes_last_error(const ttunlov_hermes_runtime_t *runtime_handle);

/**
 * Returns the opaque `__native` registry handle owned by `runtime_handle`.
 * Valid for the lifetime of `runtime_handle` on its owning OS thread.
 */
ttunlov_native_registry_t *
ttunlov_hermes_native_registry(ttunlov_hermes_runtime_t *runtime_handle);

/**
 * Registers a synchronous variadic-string host function at
 * `__native.<property_name>`.
 */
ttunlov_bridge_status_t ttunlov_native_register_strings_fn(
    ttunlov_native_registry_t *registry, const char *property_name,
    ttunlov_host_fn_strings_v1 callback, void *callback_context);

/**
 * Registers a synchronous string-returning host RPC function at
 * `__native.<property_name>` capable of returning UTF-8 strings or throwing
 * typed `Error`, `TypeError`, or `RangeError` exceptions.
 */
ttunlov_bridge_status_t ttunlov_native_register_string_rpc_fn(
    ttunlov_native_registry_t *registry, const char *property_name,
    ttunlov_host_fn_string_rpc_v1 callback, void *callback_context);

/**
 * Registers a synchronous binary-buffer host RPC function at
 * `__native.<property_name>` taking `(operation, metaJson, inputBytes?)` and
 * returning an `ArrayBuffer` or throwing a typed JS error.
 */
ttunlov_bridge_status_t ttunlov_native_register_binary_rpc_fn(
    ttunlov_native_registry_t *registry, const char *property_name,
    ttunlov_host_fn_binary_rpc_v1 callback, void *callback_context);

/**
 * Registers a zero-copy synchronous read-only binary-buffer host function at
 * `__native.<property_name>`.
 */
ttunlov_bridge_status_t ttunlov_native_register_bytes_fn(
    ttunlov_native_registry_t *registry, const char *property_name,
    ttunlov_host_fn_bytes_v1 callback, void *callback_context);

/**
 * Registers a zero-copy synchronous mutable binary-buffer host function at
 * `__native.<property_name>`, allowing in-place mutation without copying.
 */
ttunlov_bridge_status_t ttunlov_native_register_bytes_mut_fn(
    ttunlov_native_registry_t *registry, const char *property_name,
    ttunlov_host_fn_bytes_mut_v1 callback, void *callback_context);

/**
 * Registers a synchronous unsigned 64-bit numeric host function at
 * `__native.<property_name>`.
 */
ttunlov_bridge_status_t ttunlov_native_register_u64_fn(
    ttunlov_native_registry_t *registry, const char *property_name,
    ttunlov_host_fn_u64_v1 callback, void *callback_context);

/**
 * Registers a zero-copy external `ArrayBuffer` property at
 * `__native.<property_name>` backed directly by static read-only host bytes
 * (`buffer_pointer`, `buffer_byte_length`).
 *
 * The backing memory must remain valid for the entire lifetime of the runtime
 * (for example, static `.rodata` bytes) and must never be mutated from JS.
 */
ttunlov_bridge_status_t ttunlov_native_register_static_buffer(
    ttunlov_native_registry_t *registry, const char *property_name,
    const uint8_t *buffer_pointer, size_t buffer_byte_length);

/**
 * Evaluates a statically compiled Static Hermes unit (`sh_export_app_unit`)
 * inside `runtime_handle` without invoking any runtime JavaScript parser.
 */
ttunlov_bridge_status_t
ttunlov_hermes_eval_sh_unit(ttunlov_hermes_runtime_t *runtime_handle,
                            ttunlov_sh_unit_creator_fn unit_factory);

/**
 * Invokes `globalThis.__boot(__native, entry_identifier)` and drains pending
 * microtasks, returning `TTUNLOV_BRIDGE_ERR_JS_EXCEPTION` if bootstrap rejects
 * or throws synchronously.
 */
ttunlov_bridge_status_t
ttunlov_hermes_call_boot(ttunlov_hermes_runtime_t *runtime_handle,
                         uint32_t entry_identifier);

/**
 * Invokes `globalThis.__boot(__native, entry_identifier)`, attaches settlement
 * hooks to any returned thenable, and drains initial microtasks.
 * `settlement_callback` is guaranteed to be called at most once.
 */
ttunlov_bridge_status_t ttunlov_hermes_start_boot(
    ttunlov_hermes_runtime_t *runtime_handle, uint32_t entry_identifier,
    ttunlov_boot_settled_fn settlement_callback, void *callback_context);

/**
 * Invokes `__native.<function_name>(first_argument)` on the owning JavaScript
 * thread and immediately drains all pending microtasks.
 */
ttunlov_bridge_status_t ttunlov_hermes_invoke_native_callback_u64(
    ttunlov_hermes_runtime_t *runtime_handle, const char *function_name,
    uint64_t first_argument);

/**
 * Synchronously invokes `__native.<function_name>(payload_utf8)` on the
 * currently executing JavaScript thread (re-entrantly from inside a host RPC)
 * and returns the UTF-8 string result via `*output_pointer` and
 * `*output_byte_length`.
 *
 * On `TTUNLOV_BRIDGE_ERR_JS_EXCEPTION`, `*output_pointer` holds the formatted
 * JavaScript error message. Caller must invoke `*output_deallocator` (if
 * non-null) once the output bytes have been copied.
 */
ttunlov_bridge_status_t ttunlov_hermes_invoke_current_native_string_callback(
    const char *function_name, const char *payload_utf8,
    size_t payload_byte_length, char **output_pointer,
    size_t *output_byte_length, ttunlov_rpc_free_fn *output_deallocator,
    void **output_deallocator_context);

/**
 * Reads a UTF-8 string property from `globalThis.<property_name>` into
 * `output_buffer` (always nul-terminated on success). Sets
 * `*output_byte_length` to the UTF-8 byte length excluding the trailing nul.
 */
ttunlov_bridge_status_t ttunlov_hermes_get_global_string(
    ttunlov_hermes_runtime_t *runtime_handle, const char *property_name,
    char *output_buffer, size_t output_capacity, size_t *output_byte_length);

#ifdef __cplusplus
} /* extern "C" */
#endif

#endif /* TTUNLOV_HERMES_BRIDGE_H */
