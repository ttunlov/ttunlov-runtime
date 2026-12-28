#include "hermes_bridge.h"

#include <cmath>
#include <cstdio>
#include <cstring>
#include <exception>
#include <memory>
#include <optional>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include <hermes/Public/RuntimeConfig.h>
#include <hermes/hermes.h>
#include <jsi/instrumentation.h>
#include <jsi/jsi.h>

#if defined(__has_include)
#if __has_include(<hermes/extensions/Intrinsics.h>)
#include <hermes/extensions/Intrinsics.h>
#else
#error "Could not locate Static Hermes extensions/Intrinsics.h header"
#endif
#if __has_include(<hermes/extensions/TextEncoder.h>)
#include <hermes/extensions/TextEncoder.h>
#else
#error "Could not locate Static Hermes extensions/TextEncoder.h header"
#endif
#if __has_include(<hermes/extensions/contrib/TextDecoder.h>)
#include <hermes/extensions/contrib/TextDecoder.h>
#else
#error "Could not locate Static Hermes extensions/contrib/TextDecoder.h header"
#endif
#else
#error                                                                         \
    "Compiler must support __has_include to locate Static Hermes extension headers"
#endif

namespace facebook {
namespace hermes {

// Override Static Hermes's default installExtensions() entry point so
// makeHermesRuntime() selectively installs ONLY TextEncoder and TextDecoder,
// suppressing Worker, Dummy, and ContribDummy extensions (Architecture ADR 1).
void installExtensions(jsi::Runtime &runtime, jsi::Object extensions) {
  captureIntrinsics(runtime);
  installTextEncoder(runtime, extensions);
  installTextDecoder(runtime, extensions);
}

} // namespace hermes
} // namespace facebook

namespace jsi = facebook::jsi;

struct ttunlov_native_registry {
  ttunlov_hermes_runtime *owner_runtime;
  std::unique_ptr<jsi::Object> native_namespace;
};

struct ttunlov_hermes_runtime {
  std::thread::id owner_thread_identifier;
  std::shared_ptr<bool> is_alive = std::make_shared<bool>(true);
  std::unique_ptr<facebook::hermes::HermesRuntime> hermes_runtime;
  ttunlov_native_registry native_registry;
  std::string last_error_message;

  bool is_on_owner_thread() const noexcept {
    return std::this_thread::get_id() == owner_thread_identifier;
  }
};

namespace {

constexpr int kDrainAllMicrotasks = -1;
constexpr double kMaximumUnsigned64Exclusive = 18446744073709551616.0; // 2^64
constexpr const char *kHiddenGlobalPropertyNames[] = {
    "HermesInternal", "Worker", "Dummy", "ContribDummy"};

void clear_last_error(ttunlov_hermes_runtime *runtime_handle) {
  if (runtime_handle != nullptr) {
    runtime_handle->last_error_message.clear();
  }
}

ttunlov_bridge_status_t record_error(ttunlov_hermes_runtime *runtime_handle,
                                     ttunlov_bridge_status_t status_code,
                                     std::string message) {
  if (runtime_handle != nullptr) {
    runtime_handle->last_error_message = std::move(message);
  }
  return status_code;
}

std::string format_js_error(const jsi::JSError &js_error) {
  const std::string &stack_trace = js_error.getStack();
  if (!stack_trace.empty()) {
    return stack_trace;
  }
  return js_error.getMessage();
}

std::string format_rejection_reason(jsi::Runtime &jsi_runtime,
                                    const jsi::Value &rejection_reason) {
  if (rejection_reason.isObject()) {
    jsi::Object reason_object = rejection_reason.asObject(jsi_runtime);
    if (reason_object.hasProperty(jsi_runtime, "stack")) {
      jsi::Value stack_property =
          reason_object.getProperty(jsi_runtime, "stack");
      if (stack_property.isString()) {
        std::string stack_trace =
            stack_property.asString(jsi_runtime).utf8(jsi_runtime);
        if (!stack_trace.empty()) {
          return stack_trace;
        }
      }
    }
  }
  return rejection_reason.toString(jsi_runtime).utf8(jsi_runtime);
}

thread_local ttunlov_hermes_runtime *g_active_runtime = nullptr;

struct ActiveRuntimeGuard {
  ttunlov_hermes_runtime *previous;

  explicit ActiveRuntimeGuard(ttunlov_hermes_runtime *current)
      : previous(g_active_runtime) {
    g_active_runtime = current;
  }

  ~ActiveRuntimeGuard() { g_active_runtime = previous; }
};

void delete_owned_utf8_buffer(void * /*deallocator_context*/,
                              char *buffer_pointer,
                              size_t /*buffer_byte_length*/) {
  delete[] buffer_pointer;
}

void write_owned_utf8_output(const std::string &text, char **output_pointer,
                             size_t *output_byte_length,
                             ttunlov_rpc_free_fn *output_deallocator,
                             void **output_deallocator_context) {
  if (output_pointer == nullptr || output_byte_length == nullptr) {
    return;
  }
  char *copy = new char[text.size() + 1];
  std::memcpy(copy, text.data(), text.size());
  copy[text.size()] = '\0';
  *output_pointer = copy;
  *output_byte_length = text.size();
  if (output_deallocator != nullptr) {
    *output_deallocator = delete_owned_utf8_buffer;
  }
  if (output_deallocator_context != nullptr) {
    *output_deallocator_context = nullptr;
  }
}

template <typename Operation>
ttunlov_bridge_status_t execute_guarded(ttunlov_hermes_runtime *runtime_handle,
                                        Operation &&operation) {
  if (runtime_handle == nullptr) {
    return TTUNLOV_BRIDGE_ERR_INVALID_ARG;
  }
  if (!runtime_handle->is_on_owner_thread()) {
    return TTUNLOV_BRIDGE_ERR_THREAD_AFFINITY;
  }
  clear_last_error(runtime_handle);
  ActiveRuntimeGuard active_guard(runtime_handle);

  try {
    return operation(*runtime_handle->hermes_runtime);
  } catch (const jsi::JSError &js_error) {
    return record_error(runtime_handle, TTUNLOV_BRIDGE_ERR_JS_EXCEPTION,
                        format_js_error(js_error));
  } catch (const std::exception &exception) {
    return record_error(runtime_handle, TTUNLOV_BRIDGE_ERR_INTERNAL,
                        exception.what());
  }
}

template <typename HostCallback>
ttunlov_bridge_status_t
register_native_function(ttunlov_native_registry_t *registry,
                         const char *property_name, unsigned parameter_count,
                         HostCallback &&host_callback) {
  if (registry == nullptr || registry->owner_runtime == nullptr ||
      property_name == nullptr) {
    return TTUNLOV_BRIDGE_ERR_INVALID_ARG;
  }
  return execute_guarded(
      registry->owner_runtime, [&](jsi::Runtime &jsi_runtime) {
        jsi::PropNameID property_identifier =
            jsi::PropNameID::forUtf8(jsi_runtime, property_name);
        jsi::Function host_function = jsi::Function::createFromHostFunction(
            jsi_runtime, property_identifier, parameter_count,
            std::forward<HostCallback>(host_callback));
        registry->native_namespace->setProperty(
            jsi_runtime, property_identifier, std::move(host_function));
        return TTUNLOV_BRIDGE_OK;
      });
}

enum class FunctionLookupStatus {
  Found,
  Missing,
  NotAFunction,
};

struct FunctionLookupResult {
  FunctionLookupStatus status;
  std::optional<jsi::Function> function;
};

FunctionLookupResult lookup_function_property(jsi::Runtime &jsi_runtime,
                                              const jsi::Object &object,
                                              const char *property_name) {
  if (!object.hasProperty(jsi_runtime, property_name)) {
    return FunctionLookupResult{FunctionLookupStatus::Missing, std::nullopt};
  }
  jsi::Value property_value = object.getProperty(jsi_runtime, property_name);
  if (!property_value.isObject() ||
      !property_value.asObject(jsi_runtime).isFunction(jsi_runtime)) {
    return FunctionLookupResult{FunctionLookupStatus::NotAFunction,
                                std::nullopt};
  }
  return FunctionLookupResult{
      FunctionLookupStatus::Found,
      property_value.asObject(jsi_runtime).asFunction(jsi_runtime)};
}

template <typename ByteT> struct RpcBufferGuard {
  ByteT *buffer_pointer = nullptr;
  size_t buffer_byte_length = 0;
  ttunlov_rpc_free_fn deallocator = nullptr;
  void *deallocator_context = nullptr;

  ~RpcBufferGuard() {
    if (deallocator != nullptr && buffer_pointer != nullptr) {
      deallocator(deallocator_context, reinterpret_cast<char *>(buffer_pointer),
                  buffer_byte_length);
    }
  }
};

struct BootSettlementState {
  ttunlov_hermes_runtime *runtime_handle;
  std::shared_ptr<bool> runtime_is_alive;
  ttunlov_boot_settled_fn settlement_callback;
  void *callback_context;
  bool has_settled = false;
  bool is_disarmed = false;

  void disarm() noexcept {
    is_disarmed = true;
    settlement_callback = nullptr;
    callback_context = nullptr;
  }

  void notify_resolved() {
    if (has_settled || is_disarmed) {
      return;
    }
    has_settled = true;
    if (settlement_callback != nullptr) {
      settlement_callback(callback_context, false, nullptr, 0);
    }
  }

  void notify_rejected(std::string error_message) {
    if (has_settled) {
      return;
    }
    has_settled = true;
    if (runtime_handle != nullptr && runtime_is_alive && *runtime_is_alive) {
      runtime_handle->last_error_message = error_message;
    }
    if (!is_disarmed && settlement_callback != nullptr) {
      settlement_callback(callback_context, true, error_message.c_str(),
                          error_message.size());
    }
  }
};

struct BootSettlementDisarmGuard {
  std::shared_ptr<BootSettlementState> settlement_state;

  ~BootSettlementDisarmGuard() {
    if (settlement_state != nullptr) {
      settlement_state->disarm();
    }
  }
};

struct MarshaledStringArguments {
  std::vector<std::string> owned_strings;
  std::vector<const char *> string_pointers;
  std::vector<size_t> byte_lengths;
};

MarshaledStringArguments marshal_string_arguments(jsi::Runtime &jsi_runtime,
                                                  const jsi::Value *arguments,
                                                  size_t argument_count) {
  MarshaledStringArguments marshaled;
  marshaled.owned_strings.reserve(argument_count);
  marshaled.string_pointers.reserve(argument_count);
  marshaled.byte_lengths.reserve(argument_count);
  for (size_t argument_index = 0; argument_index < argument_count;
       ++argument_index) {
    marshaled.owned_strings.push_back(
        arguments[argument_index].toString(jsi_runtime).utf8(jsi_runtime));
  }
  for (const std::string &text : marshaled.owned_strings) {
    marshaled.string_pointers.push_back(text.c_str());
    marshaled.byte_lengths.push_back(text.size());
  }
  return marshaled;
}

struct BorrowedBufferSlice {
  uint8_t *buffer_pointer;
  size_t byte_length;
};

size_t validate_view_bound(jsi::Runtime &jsi_runtime,
                           const jsi::Object &view_object,
                           const char *property_name,
                           size_t maximum_allowed_bytes, size_t default_bytes) {
  if (!view_object.hasProperty(jsi_runtime, property_name)) {
    return default_bytes;
  }
  jsi::Value bound_property =
      view_object.getProperty(jsi_runtime, property_name);
  if (!bound_property.isNumber()) {
    throw jsi::JSError(jsi_runtime,
                       std::string("Invalid ArrayBufferView ") + property_name);
  }
  const double bound_number = bound_property.asNumber();
  const bool is_integer = std::floor(bound_number) == bound_number;
  if (!std::isfinite(bound_number) || bound_number < 0.0 || !is_integer ||
      bound_number > static_cast<double>(maximum_allowed_bytes)) {
    throw jsi::JSError(jsi_runtime, std::string("ArrayBufferView ") +
                                        property_name + " out of bounds");
  }
  return static_cast<size_t>(bound_number);
}

BorrowedBufferSlice extract_buffer_slice_from_value(jsi::Runtime &jsi_runtime,
                                                    const jsi::Value &value) {
  if (!value.isObject()) {
    throw jsi::JSError(jsi_runtime,
                       "Expected ArrayBuffer or ArrayBufferView argument");
  }

  jsi::Object candidate_object = value.asObject(jsi_runtime);
  if (candidate_object.isArrayBuffer(jsi_runtime)) {
    jsi::ArrayBuffer array_buffer =
        candidate_object.getArrayBuffer(jsi_runtime);
    return BorrowedBufferSlice{array_buffer.data(jsi_runtime),
                               array_buffer.size(jsi_runtime)};
  }

  if (!candidate_object.hasProperty(jsi_runtime, "buffer")) {
    throw jsi::JSError(jsi_runtime,
                       "Expected ArrayBuffer or ArrayBufferView argument");
  }

  jsi::Value backing_property =
      candidate_object.getProperty(jsi_runtime, "buffer");
  if (!backing_property.isObject() ||
      !backing_property.asObject(jsi_runtime).isArrayBuffer(jsi_runtime)) {
    throw jsi::JSError(jsi_runtime,
                       "Expected ArrayBuffer or ArrayBufferView argument");
  }

  jsi::ArrayBuffer array_buffer =
      backing_property.asObject(jsi_runtime).getArrayBuffer(jsi_runtime);
  const size_t backing_byte_length = array_buffer.size(jsi_runtime);
  const size_t byte_offset = validate_view_bound(
      jsi_runtime, candidate_object, "byteOffset", backing_byte_length, 0);
  const size_t remaining_byte_length = backing_byte_length - byte_offset;
  const size_t view_byte_length =
      validate_view_bound(jsi_runtime, candidate_object, "byteLength",
                          remaining_byte_length, remaining_byte_length);

  return BorrowedBufferSlice{array_buffer.data(jsi_runtime) + byte_offset,
                             view_byte_length};
}

BorrowedBufferSlice extract_buffer_slice(jsi::Runtime &jsi_runtime,
                                         const jsi::Value *arguments,
                                         size_t argument_count) {
  if (argument_count < 1) {
    throw jsi::JSError(jsi_runtime,
                       "Expected ArrayBuffer or ArrayBufferView argument");
  }
  return extract_buffer_slice_from_value(jsi_runtime, arguments[0]);
}

uint64_t clamp_double_to_u64(double numeric_value) noexcept {
  if (!std::isfinite(numeric_value) || numeric_value <= 0.0) {
    return 0;
  }
  // Avoid undefined behavior when converting out-of-range doubles to uint64_t.
  if (numeric_value >= kMaximumUnsigned64Exclusive) {
    return UINT64_MAX;
  }
  return static_cast<uint64_t>(numeric_value);
}

void delete_global_property(jsi::Runtime &jsi_runtime,
                            const char *property_name) {
  jsi::Object global_object = jsi_runtime.global();
  if (!global_object.hasProperty(jsi_runtime, property_name)) {
    return;
  }

  if (global_object.hasProperty(jsi_runtime, "Reflect")) {
    jsi::Value reflect_value =
        global_object.getProperty(jsi_runtime, "Reflect");
    if (reflect_value.isObject()) {
      FunctionLookupResult delete_lookup = lookup_function_property(
          jsi_runtime, reflect_value.asObject(jsi_runtime), "deleteProperty");
      if (delete_lookup.status == FunctionLookupStatus::Found) {
        jsi::Value is_deleted_value = delete_lookup.function->call(
            jsi_runtime, global_object,
            jsi::String::createFromAscii(jsi_runtime, property_name));
        if (is_deleted_value.isBool() && is_deleted_value.getBool()) {
          return;
        }
      }
    }
  }

  global_object.setProperty(jsi_runtime, property_name,
                            jsi::Value::undefined());
}

jsi::Function create_promise_rejection_callback(
    jsi::Runtime &jsi_runtime, ttunlov_hermes_runtime *owner_runtime,
    const char *function_name, unsigned parameter_count, bool is_handled) {
  return jsi::Function::createFromHostFunction(
      jsi_runtime, jsi::PropNameID::forAscii(jsi_runtime, function_name),
      parameter_count,
      [owner_runtime, is_handled](
          jsi::Runtime &callback_runtime, const jsi::Value & /*receiver*/,
          const jsi::Value *arguments, size_t argument_count) -> jsi::Value {
        if (owner_runtime == nullptr ||
            !owner_runtime->native_registry.native_namespace) {
          return jsi::Value::undefined();
        }
        try {
          jsi::Object &native_namespace =
              *owner_runtime->native_registry.native_namespace;
          FunctionLookupResult handler_lookup = lookup_function_property(
              callback_runtime, native_namespace, "__on_promise_rejection");
          if (handler_lookup.status != FunctionLookupStatus::Found) {
            return jsi::Value::undefined();
          }
          jsi::Value promise_argument =
              argument_count > 0 ? jsi::Value(callback_runtime, arguments[0])
                                 : jsi::Value::undefined();
          jsi::Value reason_argument =
              (!is_handled && argument_count > 1)
                  ? jsi::Value(callback_runtime, arguments[1])
                  : jsi::Value::undefined();
          handler_lookup.function->call(callback_runtime,
                                        jsi::Value(is_handled),
                                        promise_argument, reason_argument);
        } catch (...) {
          // Integrator callbacks must never throw into Hermes Promise
          // internals.
        }
        return jsi::Value::undefined();
      });
}

void install_promise_rejection_tracker(ttunlov_hermes_runtime *owner_runtime) {
  jsi::Runtime &jsi_runtime = *owner_runtime->hermes_runtime;
  jsi::Object global_object = jsi_runtime.global();
  if (!global_object.hasProperty(jsi_runtime, "HermesInternal")) {
    return;
  }
  jsi::Value hermes_internal_value =
      global_object.getProperty(jsi_runtime, "HermesInternal");
  if (!hermes_internal_value.isObject()) {
    return;
  }
  jsi::Object hermes_internal_object =
      hermes_internal_value.asObject(jsi_runtime);
  FunctionLookupResult enable_tracker_lookup = lookup_function_property(
      jsi_runtime, hermes_internal_object, "enablePromiseRejectionTracker");
  if (enable_tracker_lookup.status != FunctionLookupStatus::Found) {
    return;
  }

  jsi::Object tracker_options(jsi_runtime);
  tracker_options.setProperty(
      jsi_runtime, "onReject",
      create_promise_rejection_callback(
          jsi_runtime, owner_runtime, "__ttunlov_on_promise_reject", 2, false));
  tracker_options.setProperty(
      jsi_runtime, "onHandle",
      create_promise_rejection_callback(
          jsi_runtime, owner_runtime, "__ttunlov_on_promise_handle", 1, true));
  enable_tracker_lookup.function->callWithThis(
      jsi_runtime, hermes_internal_object, std::move(tracker_options));
}

const char *error_constructor_name_for_rpc_status(ttunlov_rpc_status_t status) {
  switch (status) {
  case TTUNLOV_RPC_ERR_TYPE_ERROR:
    return "TypeError";
  case TTUNLOV_RPC_ERR_RANGE_ERROR:
    return "RangeError";
  default:
    return "Error";
  }
}

[[noreturn]] void throw_rpc_js_error(jsi::Runtime &jsi_runtime,
                                     ttunlov_rpc_status_t rpc_status,
                                     const uint8_t *payload_bytes,
                                     size_t payload_byte_length) {
  const bool has_payload = payload_bytes != nullptr && payload_byte_length > 0;
  const uint8_t *utf8_bytes =
      has_payload ? payload_bytes : reinterpret_cast<const uint8_t *>("");
  const size_t utf8_byte_length = has_payload ? payload_byte_length : 0;

  const char *error_constructor_name =
      error_constructor_name_for_rpc_status(rpc_status);
  jsi::String error_message_string =
      jsi::String::createFromUtf8(jsi_runtime, utf8_bytes, utf8_byte_length);
  jsi::Function error_constructor = jsi_runtime.global().getPropertyAsFunction(
      jsi_runtime, error_constructor_name);
  jsi::Value error_instance = error_constructor.callAsConstructor(
      jsi_runtime, std::move(error_message_string));
  throw jsi::JSError(jsi_runtime, std::move(error_instance));
}

template <typename BytesCallback>
ttunlov_bridge_status_t
register_bytes_function(ttunlov_native_registry_t *registry,
                        const char *property_name, BytesCallback callback,
                        void *callback_context, const char *error_prefix) {
  if (callback == nullptr) {
    return TTUNLOV_BRIDGE_ERR_INVALID_ARG;
  }
  return register_native_function(
      registry, property_name, 1,
      [callback, callback_context, error_prefix](
          jsi::Runtime &call_runtime, const jsi::Value & /*receiver*/,
          const jsi::Value *arguments, size_t argument_count) -> jsi::Value {
        BorrowedBufferSlice slice =
            extract_buffer_slice(call_runtime, arguments, argument_count);
        const int32_t return_code =
            callback(callback_context, slice.buffer_pointer, slice.byte_length);
        if (return_code != 0) {
          throw jsi::JSError(call_runtime, std::string(error_prefix) +
                                               std::to_string(return_code));
        }
        return jsi::Value::undefined();
      });
}

std::pair<ttunlov_bridge_status_t, std::shared_ptr<BootSettlementState>>
start_boot_internal(ttunlov_hermes_runtime_t *runtime_handle,
                    uint32_t entry_identifier,
                    ttunlov_boot_settled_fn settlement_callback,
                    void *callback_context) {
  std::shared_ptr<BootSettlementState> settlement_state;
  const ttunlov_bridge_status_t status =
      execute_guarded(runtime_handle, [&](jsi::Runtime &jsi_runtime) {
        settlement_state = std::make_shared<BootSettlementState>(
            BootSettlementState{runtime_handle, runtime_handle->is_alive,
                                settlement_callback, callback_context});

        try {
          jsi::Object global_object = jsi_runtime.global();
          FunctionLookupResult boot_lookup =
              lookup_function_property(jsi_runtime, global_object, "__boot");
          if (boot_lookup.status == FunctionLookupStatus::Missing) {
            return record_error(runtime_handle, TTUNLOV_BRIDGE_ERR_MISSING_BOOT,
                                "globalThis.__boot is not defined");
          }
          if (boot_lookup.status == FunctionLookupStatus::NotAFunction) {
            return record_error(runtime_handle, TTUNLOV_BRIDGE_ERR_MISSING_BOOT,
                                "globalThis.__boot is not a function");
          }

          jsi::Value boot_return_value = boot_lookup.function->call(
              jsi_runtime,
              jsi::Value(jsi_runtime,
                         *runtime_handle->native_registry.native_namespace),
              jsi::Value(static_cast<double>(entry_identifier)));

          bool is_thenable = false;
          if (boot_return_value.isObject()) {
            jsi::Object return_object = boot_return_value.asObject(jsi_runtime);
            FunctionLookupResult then_lookup =
                lookup_function_property(jsi_runtime, return_object, "then");
            if (then_lookup.status == FunctionLookupStatus::Found) {
              is_thenable = true;
              jsi::Function on_fulfilled =
                  jsi::Function::createFromHostFunction(
                      jsi_runtime,
                      jsi::PropNameID::forAscii(jsi_runtime,
                                                "__ttunlov_boot_resolve"),
                      1,
                      [settlement_state](
                          jsi::Runtime & /*callback_runtime*/,
                          const jsi::Value & /*receiver*/,
                          const jsi::Value * /*arguments*/,
                          size_t /*argument_count*/) -> jsi::Value {
                        settlement_state->notify_resolved();
                        return jsi::Value::undefined();
                      });

              jsi::Function on_rejected = jsi::Function::createFromHostFunction(
                  jsi_runtime,
                  jsi::PropNameID::forAscii(jsi_runtime,
                                            "__ttunlov_boot_reject"),
                  1,
                  [settlement_state](jsi::Runtime &callback_runtime,
                                     const jsi::Value & /*receiver*/,
                                     const jsi::Value *arguments,
                                     size_t argument_count) -> jsi::Value {
                    std::string error_message =
                        argument_count > 0 ? format_rejection_reason(
                                                 callback_runtime, arguments[0])
                                           : "Unhandled rejection in __boot";
                    settlement_state->notify_rejected(std::move(error_message));
                    return jsi::Value::undefined();
                  });

              then_lookup.function->callWithThis(jsi_runtime, return_object,
                                                 std::move(on_fulfilled),
                                                 std::move(on_rejected));
            }
          }

          jsi_runtime.drainMicrotasks(kDrainAllMicrotasks);
          if (!is_thenable) {
            settlement_state->notify_resolved();
          }
          return TTUNLOV_BRIDGE_OK;
        } catch (const jsi::JSError &js_error) {
          std::string formatted_error = format_js_error(js_error);
          settlement_state->notify_rejected(formatted_error);
          return record_error(runtime_handle, TTUNLOV_BRIDGE_ERR_JS_EXCEPTION,
                              std::move(formatted_error));
        }
      });
  return {status, std::move(settlement_state)};
}

} // namespace

extern "C" {

ttunlov_hermes_runtime_t *ttunlov_hermes_runtime_create(void) {
  try {
    auto runtime_owner = std::make_unique<ttunlov_hermes_runtime>();
    runtime_owner->owner_thread_identifier = std::this_thread::get_id();

    ::hermes::vm::RuntimeConfig runtime_configuration =
        ::hermes::vm::RuntimeConfig::Builder()
            .withMicrotaskQueue(true)
            .withEnableHermesInternal(false)
            .withEnableHermesInternalTestMethods(false)
            .build();

    runtime_owner->hermes_runtime =
        facebook::hermes::makeHermesRuntime(runtime_configuration);
    if (!runtime_owner->hermes_runtime) {
      return nullptr;
    }

    runtime_owner->native_registry.owner_runtime = runtime_owner.get();
    runtime_owner->native_registry.native_namespace =
        std::make_unique<jsi::Object>(*runtime_owner->hermes_runtime);

    // Wire native unhandled Promise rejection tracking before hiding
    // HermesInternal.
    install_promise_rejection_tracker(runtime_owner.get());

    // TextEncoder and TextDecoder are installed during makeHermesRuntime() via
    // our facebook::hermes::installExtensions() override above.
    for (const char *hidden_property_name : kHiddenGlobalPropertyNames) {
      delete_global_property(*runtime_owner->hermes_runtime,
                             hidden_property_name);
    }

    return runtime_owner.release();
  } catch (const std::exception &exception) {
    std::fprintf(stderr, "ttunlov_hermes_runtime_create error: %s\n",
                 exception.what());
    return nullptr;
  } catch (...) {
    std::fprintf(stderr,
                 "ttunlov_hermes_runtime_create error: unknown exception\n");
    return nullptr;
  }
}

void ttunlov_hermes_runtime_destroy(ttunlov_hermes_runtime_t *runtime_handle) {
  if (runtime_handle == nullptr) {
    return;
  }
  if (!runtime_handle->is_on_owner_thread()) {
    std::fprintf(stderr, "ttunlov_hermes_runtime_destroy warning: called from "
                         "non-owning thread; skipping destruction\n");
    return;
  }
  *runtime_handle->is_alive = false;
  runtime_handle->native_registry.native_namespace.reset();
  runtime_handle->hermes_runtime.reset();
  delete runtime_handle;
}

const char *
ttunlov_hermes_last_error(const ttunlov_hermes_runtime_t *runtime_handle) {
  return (runtime_handle != nullptr)
             ? runtime_handle->last_error_message.c_str()
             : "";
}

ttunlov_native_registry_t *
ttunlov_hermes_native_registry(ttunlov_hermes_runtime_t *runtime_handle) {
  if (runtime_handle == nullptr || !runtime_handle->is_on_owner_thread()) {
    return nullptr;
  }
  return &runtime_handle->native_registry;
}

ttunlov_bridge_status_t ttunlov_native_register_strings_fn(
    ttunlov_native_registry_t *registry, const char *property_name,
    ttunlov_host_fn_strings_v1 callback, void *callback_context) {
  if (callback == nullptr) {
    return TTUNLOV_BRIDGE_ERR_INVALID_ARG;
  }
  return register_native_function(
      registry, property_name, 0,
      [callback, callback_context](
          jsi::Runtime &call_runtime, const jsi::Value & /*receiver*/,
          const jsi::Value *arguments, size_t argument_count) -> jsi::Value {
        MarshaledStringArguments marshaled =
            marshal_string_arguments(call_runtime, arguments, argument_count);
        callback(callback_context, marshaled.string_pointers.data(),
                 marshaled.byte_lengths.data(), argument_count);
        return jsi::Value::undefined();
      });
}

ttunlov_bridge_status_t ttunlov_native_register_string_rpc_fn(
    ttunlov_native_registry_t *registry, const char *property_name,
    ttunlov_host_fn_string_rpc_v1 callback, void *callback_context) {
  if (callback == nullptr) {
    return TTUNLOV_BRIDGE_ERR_INVALID_ARG;
  }
  return register_native_function(
      registry, property_name, 0,
      [callback, callback_context](
          jsi::Runtime &call_runtime, const jsi::Value & /*receiver*/,
          const jsi::Value *arguments, size_t argument_count) -> jsi::Value {
        MarshaledStringArguments marshaled =
            marshal_string_arguments(call_runtime, arguments, argument_count);

        RpcBufferGuard<char> response_guard;

        ttunlov_rpc_status_t rpc_status = callback(
            callback_context, marshaled.string_pointers.data(),
            marshaled.byte_lengths.data(), argument_count,
            &response_guard.buffer_pointer, &response_guard.buffer_byte_length,
            &response_guard.deallocator, &response_guard.deallocator_context);

        const uint8_t *utf8_bytes =
            reinterpret_cast<const uint8_t *>(response_guard.buffer_pointer);
        if (rpc_status == TTUNLOV_RPC_OK) {
          const bool has_payload = response_guard.buffer_pointer != nullptr &&
                                   response_guard.buffer_byte_length > 0;
          return jsi::String::createFromUtf8(
              call_runtime,
              has_payload ? utf8_bytes : reinterpret_cast<const uint8_t *>(""),
              has_payload ? response_guard.buffer_byte_length : 0);
        }

        throw_rpc_js_error(call_runtime, rpc_status, utf8_bytes,
                           response_guard.buffer_byte_length);
      });
}

ttunlov_bridge_status_t ttunlov_native_register_binary_rpc_fn(
    ttunlov_native_registry_t *registry, const char *property_name,
    ttunlov_host_fn_binary_rpc_v1 callback, void *callback_context) {
  if (callback == nullptr) {
    return TTUNLOV_BRIDGE_ERR_INVALID_ARG;
  }
  return register_native_function(
      registry, property_name, 3,
      [callback, callback_context](
          jsi::Runtime &call_runtime, const jsi::Value & /*receiver*/,
          const jsi::Value *arguments, size_t argument_count) -> jsi::Value {
        const std::string operation_utf8 =
            (argument_count >= 1 && !arguments[0].isUndefined() &&
             !arguments[0].isNull())
                ? arguments[0].toString(call_runtime).utf8(call_runtime)
                : std::string();
        const std::string meta_json_utf8 =
            (argument_count >= 2 && !arguments[1].isUndefined() &&
             !arguments[1].isNull())
                ? arguments[1].toString(call_runtime).utf8(call_runtime)
                : std::string("{}");

        const uint8_t *input_pointer = nullptr;
        size_t input_byte_length = 0;
        if (argument_count >= 3 && !arguments[2].isUndefined() &&
            !arguments[2].isNull()) {
          BorrowedBufferSlice borrowed =
              extract_buffer_slice_from_value(call_runtime, arguments[2]);
          input_pointer = borrowed.buffer_pointer;
          input_byte_length = borrowed.byte_length;
        }

        RpcBufferGuard<uint8_t> response_guard;

        ttunlov_rpc_status_t rpc_status = callback(
            callback_context, operation_utf8.c_str(), operation_utf8.size(),
            meta_json_utf8.c_str(), meta_json_utf8.size(), input_pointer,
            input_byte_length, &response_guard.buffer_pointer,
            &response_guard.buffer_byte_length, &response_guard.deallocator,
            &response_guard.deallocator_context);

        if (rpc_status == TTUNLOV_RPC_OK) {
          jsi::Function array_buffer_ctor =
              call_runtime.global().getPropertyAsFunction(call_runtime,
                                                          "ArrayBuffer");
          jsi::Value buffer_value = array_buffer_ctor.callAsConstructor(
              call_runtime,
              static_cast<double>(response_guard.buffer_byte_length));
          if (response_guard.buffer_pointer != nullptr &&
              response_guard.buffer_byte_length > 0) {
            jsi::ArrayBuffer array_buffer = buffer_value.asObject(call_runtime)
                                                .getArrayBuffer(call_runtime);
            std::memcpy(array_buffer.data(call_runtime),
                        response_guard.buffer_pointer,
                        response_guard.buffer_byte_length);
          }
          return buffer_value;
        }

        throw_rpc_js_error(call_runtime, rpc_status,
                           response_guard.buffer_pointer,
                           response_guard.buffer_byte_length);
      });
}

ttunlov_bridge_status_t ttunlov_native_register_bytes_fn(
    ttunlov_native_registry_t *registry, const char *property_name,
    ttunlov_host_fn_bytes_v1 callback, void *callback_context) {
  return register_bytes_function(
      registry, property_name, callback, callback_context,
      "Native bytes host function failed with code ");
}

ttunlov_bridge_status_t ttunlov_native_register_bytes_mut_fn(
    ttunlov_native_registry_t *registry, const char *property_name,
    ttunlov_host_fn_bytes_mut_v1 callback, void *callback_context) {
  return register_bytes_function(
      registry, property_name, callback, callback_context,
      "Native mutable bytes host function failed with code ");
}

ttunlov_bridge_status_t ttunlov_native_register_u64_fn(
    ttunlov_native_registry_t *registry, const char *property_name,
    ttunlov_host_fn_u64_v1 callback, void *callback_context) {
  if (callback == nullptr) {
    return TTUNLOV_BRIDGE_ERR_INVALID_ARG;
  }
  return register_native_function(
      registry, property_name, 0,
      [callback, callback_context](
          jsi::Runtime & /*call_runtime*/, const jsi::Value & /*receiver*/,
          const jsi::Value *arguments, size_t argument_count) -> jsi::Value {
        std::vector<uint64_t> numeric_arguments;
        numeric_arguments.reserve(argument_count);
        for (size_t argument_index = 0; argument_index < argument_count;
             ++argument_index) {
          const jsi::Value &argument = arguments[argument_index];
          if (argument.isNumber()) {
            numeric_arguments.push_back(
                clamp_double_to_u64(argument.asNumber()));
          } else if (argument.isBool()) {
            numeric_arguments.push_back(argument.getBool() ? 1ULL : 0ULL);
          } else {
            numeric_arguments.push_back(0);
          }
        }
        const uint64_t return_value =
            callback(callback_context, numeric_arguments.data(),
                     numeric_arguments.size());
        return jsi::Value(static_cast<double>(return_value));
      });
}

namespace {

class StaticReadOnlyBuffer final : public jsi::MutableBuffer {
public:
  StaticReadOnlyBuffer(const uint8_t *buffer_pointer, size_t buffer_byte_length)
      : buffer_pointer_(buffer_pointer),
        buffer_byte_length_(buffer_byte_length) {}

  size_t size() const override { return buffer_byte_length_; }

  uint8_t *data() override {
    // Safety: Wraps immutable static `.rodata` bytes kept strictly private
    // inside stdlib shims that never write to the buffer.
    return const_cast<uint8_t *>(buffer_pointer_);
  }

private:
  const uint8_t *buffer_pointer_;
  size_t buffer_byte_length_;
};

} // namespace

ttunlov_bridge_status_t ttunlov_native_register_static_buffer(
    ttunlov_native_registry_t *registry, const char *property_name,
    const uint8_t *buffer_pointer, size_t buffer_byte_length) {
  if (registry == nullptr || registry->owner_runtime == nullptr ||
      property_name == nullptr) {
    return TTUNLOV_BRIDGE_ERR_INVALID_ARG;
  }
  if (buffer_byte_length > 0 && buffer_pointer == nullptr) {
    return TTUNLOV_BRIDGE_ERR_INVALID_ARG;
  }
  return execute_guarded(
      registry->owner_runtime, [&](jsi::Runtime &jsi_runtime) {
        jsi::PropNameID property_identifier =
            jsi::PropNameID::forUtf8(jsi_runtime, property_name);
        if (buffer_byte_length == 0) {
          jsi::Function array_buffer_constructor =
              jsi_runtime.global().getPropertyAsFunction(jsi_runtime,
                                                         "ArrayBuffer");
          jsi::Value empty_buffer =
              array_buffer_constructor.callAsConstructor(jsi_runtime, 0);
          registry->native_namespace->setProperty(
              jsi_runtime, property_identifier, std::move(empty_buffer));
        } else {
          auto backing_buffer = std::make_shared<StaticReadOnlyBuffer>(
              buffer_pointer, buffer_byte_length);
          jsi::ArrayBuffer array_buffer =
              jsi_runtime.createArrayBuffer(std::move(backing_buffer));
          registry->native_namespace->setProperty(
              jsi_runtime, property_identifier, std::move(array_buffer));
        }
        return TTUNLOV_BRIDGE_OK;
      });
}

ttunlov_bridge_status_t
ttunlov_hermes_eval_sh_unit(ttunlov_hermes_runtime_t *runtime_handle,
                            ttunlov_sh_unit_creator_fn unit_factory) {
  if (unit_factory == nullptr) {
    return TTUNLOV_BRIDGE_ERR_INVALID_ARG;
  }
  return execute_guarded(runtime_handle, [&](jsi::Runtime & /*jsi_runtime*/) {
    auto *hermes_interface = jsi::castInterface<facebook::hermes::IHermes>(
        runtime_handle->hermes_runtime.get());
    if (hermes_interface == nullptr) {
      return record_error(runtime_handle, TTUNLOV_BRIDGE_ERR_INTERNAL,
                          "HermesRuntime does not expose IHermes interface");
    }
    hermes_interface->evaluateSHUnit(unit_factory);
    return TTUNLOV_BRIDGE_OK;
  });
}

ttunlov_bridge_status_t
ttunlov_hermes_call_boot(ttunlov_hermes_runtime_t *runtime_handle,
                         uint32_t entry_identifier) {
  struct SynchronousBootState {
    bool is_rejected = false;
  } settlement_state;

  auto settlement_callback = [](void *callback_context, bool is_rejected,
                                const char * /*error_message_utf8*/,
                                size_t /*error_byte_length*/) {
    if (is_rejected && callback_context != nullptr) {
      static_cast<SynchronousBootState *>(callback_context)->is_rejected = true;
    }
  };

  auto boot_outcome = start_boot_internal(
      runtime_handle, entry_identifier, settlement_callback, &settlement_state);
  BootSettlementDisarmGuard disarm_guard{std::move(boot_outcome.second)};
  if (boot_outcome.first != TTUNLOV_BRIDGE_OK) {
    return boot_outcome.first;
  }
  return settlement_state.is_rejected ? TTUNLOV_BRIDGE_ERR_JS_EXCEPTION
                                      : TTUNLOV_BRIDGE_OK;
}

ttunlov_bridge_status_t ttunlov_hermes_start_boot(
    ttunlov_hermes_runtime_t *runtime_handle, uint32_t entry_identifier,
    ttunlov_boot_settled_fn settlement_callback, void *callback_context) {
  return start_boot_internal(runtime_handle, entry_identifier,
                             settlement_callback, callback_context)
      .first;
}

ttunlov_bridge_status_t ttunlov_hermes_invoke_native_callback_u64(
    ttunlov_hermes_runtime_t *runtime_handle, const char *function_name,
    uint64_t first_argument) {
  if (function_name == nullptr) {
    return TTUNLOV_BRIDGE_ERR_INVALID_ARG;
  }
  return execute_guarded(runtime_handle, [&](jsi::Runtime &jsi_runtime) {
    jsi::Object &native_namespace =
        *runtime_handle->native_registry.native_namespace;
    FunctionLookupResult callback_lookup =
        lookup_function_property(jsi_runtime, native_namespace, function_name);
    if (callback_lookup.status == FunctionLookupStatus::Missing) {
      return record_error(runtime_handle, TTUNLOV_BRIDGE_ERR_MISSING_PROPERTY,
                          std::string("Missing __native callback: ") +
                              function_name);
    }
    if (callback_lookup.status == FunctionLookupStatus::NotAFunction) {
      return record_error(runtime_handle, TTUNLOV_BRIDGE_ERR_TYPE_MISMATCH,
                          std::string("__native property is not a function: ") +
                              function_name);
    }
    try {
      callback_lookup.function->call(
          jsi_runtime, jsi::Value(static_cast<double>(first_argument)));
      jsi_runtime.drainMicrotasks(kDrainAllMicrotasks);
      return TTUNLOV_BRIDGE_OK;
    } catch (const jsi::JSError &js_error) {
      std::string formatted_error = format_js_error(js_error);
      try {
        jsi_runtime.drainMicrotasks(kDrainAllMicrotasks);
      } catch (...) {
        // Preserve the original callback exception if microtask cleanup also
        // throws.
      }
      return record_error(runtime_handle, TTUNLOV_BRIDGE_ERR_JS_EXCEPTION,
                          std::move(formatted_error));
    }
  });
}

ttunlov_bridge_status_t ttunlov_hermes_invoke_current_native_string_callback(
    const char *function_name, const char *payload_utf8,
    size_t payload_byte_length, char **output_pointer,
    size_t *output_byte_length, ttunlov_rpc_free_fn *output_deallocator,
    void **output_deallocator_context) {
  if (function_name == nullptr || output_pointer == nullptr ||
      output_byte_length == nullptr) {
    return TTUNLOV_BRIDGE_ERR_INVALID_ARG;
  }
  *output_pointer = nullptr;
  *output_byte_length = 0;
  if (output_deallocator != nullptr) {
    *output_deallocator = nullptr;
  }
  if (output_deallocator_context != nullptr) {
    *output_deallocator_context = nullptr;
  }

  ttunlov_hermes_runtime *runtime_handle = g_active_runtime;
  if (runtime_handle == nullptr) {
    return TTUNLOV_BRIDGE_ERR_THREAD_AFFINITY;
  }
  if (!runtime_handle->is_on_owner_thread()) {
    return TTUNLOV_BRIDGE_ERR_THREAD_AFFINITY;
  }

  jsi::Runtime &jsi_runtime = *runtime_handle->hermes_runtime;
  try {
    jsi::Object &native_namespace =
        *runtime_handle->native_registry.native_namespace;
    FunctionLookupResult callback_lookup =
        lookup_function_property(jsi_runtime, native_namespace, function_name);
    if (callback_lookup.status == FunctionLookupStatus::Missing) {
      write_owned_utf8_output(std::string("Missing __native callback: ") +
                                  function_name,
                              output_pointer, output_byte_length,
                              output_deallocator, output_deallocator_context);
      return TTUNLOV_BRIDGE_ERR_MISSING_PROPERTY;
    }
    if (callback_lookup.status == FunctionLookupStatus::NotAFunction) {
      write_owned_utf8_output(
          std::string("__native property is not a function: ") + function_name,
          output_pointer, output_byte_length, output_deallocator,
          output_deallocator_context);
      return TTUNLOV_BRIDGE_ERR_TYPE_MISMATCH;
    }

    jsi::String js_payload = jsi::String::createFromUtf8(
        jsi_runtime,
        reinterpret_cast<const uint8_t *>(payload_utf8 != nullptr ? payload_utf8
                                                                  : ""),
        payload_byte_length);
    jsi::Value return_value =
        callback_lookup.function->call(jsi_runtime, js_payload);
    std::string utf8_result =
        return_value.isUndefined() || return_value.isNull()
            ? std::string()
            : return_value.toString(jsi_runtime).utf8(jsi_runtime);
    write_owned_utf8_output(utf8_result, output_pointer, output_byte_length,
                            output_deallocator, output_deallocator_context);
    return TTUNLOV_BRIDGE_OK;
  } catch (const jsi::JSError &js_error) {
    write_owned_utf8_output(format_js_error(js_error), output_pointer,
                            output_byte_length, output_deallocator,
                            output_deallocator_context);
    return TTUNLOV_BRIDGE_ERR_JS_EXCEPTION;
  } catch (const std::exception &exception) {
    write_owned_utf8_output(exception.what(), output_pointer,
                            output_byte_length, output_deallocator,
                            output_deallocator_context);
    return TTUNLOV_BRIDGE_ERR_INTERNAL;
  }
}

ttunlov_bridge_status_t ttunlov_hermes_get_global_string(
    ttunlov_hermes_runtime_t *runtime_handle, const char *property_name,
    char *output_buffer, size_t output_capacity, size_t *output_byte_length) {
  if (property_name == nullptr || output_buffer == nullptr ||
      output_capacity == 0) {
    return TTUNLOV_BRIDGE_ERR_INVALID_ARG;
  }
  return execute_guarded(runtime_handle, [&](jsi::Runtime &jsi_runtime) {
    jsi::Object global_object = jsi_runtime.global();
    if (!global_object.hasProperty(jsi_runtime, property_name)) {
      return record_error(runtime_handle, TTUNLOV_BRIDGE_ERR_MISSING_PROPERTY,
                          std::string("Missing global property: ") +
                              property_name);
    }
    jsi::Value property_value =
        global_object.getProperty(jsi_runtime, property_name);
    if (!property_value.isString()) {
      return record_error(runtime_handle, TTUNLOV_BRIDGE_ERR_TYPE_MISMATCH,
                          std::string("Global property is not a string: ") +
                              property_name);
    }
    std::string utf8_text =
        property_value.asString(jsi_runtime).utf8(jsi_runtime);
    if (output_byte_length != nullptr) {
      *output_byte_length = utf8_text.size();
    }
    if (utf8_text.size() + 1 > output_capacity) {
      return record_error(runtime_handle, TTUNLOV_BRIDGE_ERR_BUFFER_TOO_SMALL,
                          "Output buffer too small for global string");
    }
    std::memcpy(output_buffer, utf8_text.data(), utf8_text.size());
    output_buffer[utf8_text.size()] = '\0';
    return TTUNLOV_BRIDGE_OK;
  });
}

} // extern "C"
