//! Stage 2 `__boot(__native, entryId)` async bootstrap closure wrapper.

use std::collections::BTreeSet;
use std::fmt::Write;

use crate::app_config::{AppConfigSpec, generate_app_config_c};
use crate::capabilities::{
    BridgeDescriptor, CapabilityId, CapabilityReport, REGISTERED_CAPABILITIES, analyze_capabilities,
};
use crate::lowering::{lower_loop_lexical_closures, lower_template_literals};

/// Prepared Stage 2 AOT artifacts ready for `shermes` and Clang compilation.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PreparedAotArtifacts {
    /// Wrapped `bundle.js` source and exact `entry_js` line/column offsets.
    pub boot_bundle: BootBundle,
    /// Two-domain capability liveness analysis result for `bundle.js`.
    pub capabilities: CapabilityReport,
    /// Generated `app_config.c` translation unit matching `ttunlov_app_config_t`.
    pub app_config_c: String,
}

/// Lowers main and worker JavaScript bundles for Static Hermes, analyzes live capabilities,
/// wraps them in `globalThis.__boot`, and generates `app_config.c`.
#[must_use]
pub fn prepare_aot_artifacts(
    entry_js: &str,
    worker_js_sources: &[String],
    used_modules: &[String],
    mut config_spec: AppConfigSpec,
) -> PreparedAotArtifacts {
    let lowered_entry = lower_loop_lexical_closures(&lower_template_literals(entry_js));
    let mut lowered_workers = Vec::with_capacity(worker_js_sources.len());
    let mut combined_for_analysis = lowered_entry.clone();
    for worker_source in worker_js_sources {
        let lowered_worker = lower_loop_lexical_closures(&lower_template_literals(worker_source));
        combined_for_analysis.push('\n');
        combined_for_analysis.push_str(&lowered_worker);
        lowered_workers.push(lowered_worker);
    }

    let capabilities = analyze_capabilities(&combined_for_analysis, used_modules);
    let boot_bundle = wrap_multi_entry_boot_bundle_with_offsets(
        &lowered_entry,
        &lowered_workers,
        &capabilities.live,
    );

    config_spec
        .module_initializers
        .clone_from(&capabilities.module_initializers);
    if capabilities.is_live(CapabilityId::UiWindow) {
        config_spec.ui_main_loop_hook = Some("ttunlov_ui_window_main_loop".to_owned());
    }
    let app_config_c = generate_app_config_c(&config_spec);

    PreparedAotArtifacts {
        boot_bundle,
        capabilities,
        app_config_c,
    }
}

/// Wrapped `bundle.js` payload together with the exact line and column offset of `entry_js`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BootBundle {
    /// Complete `bundle.js` source text ready for `shermes`.
    pub code: String,
    /// 0-based line offset at which line 0 of `entry_js` begins inside `code`.
    pub entry_line_offset: u32,
    /// 0-based column offset prepended to every line of `entry_js` inside `code`.
    pub entry_col_offset: u32,
}

fn append_shim(out: &mut String, js_source: &str, init_call: &str) {
    let _ = writeln!(out, "  {{");
    let mut stripped_export = false;
    for line in js_source.lines() {
        if !stripped_export && let Some(rest) = line.strip_prefix("export function ") {
            stripped_export = true;
            let _ = writeln!(out, "    function {rest}");
        } else {
            let _ = writeln!(out, "    {line}");
        }
    }
    let _ = writeln!(out, "    {init_call}");
    let _ = writeln!(out, "  }}");
}

const BOOT_SHARED_HELPERS: &str = "\
  function __ttunlov_hex_nibble(code) {\n\
    if (code >= 48 && code <= 57) { return code - 48; }\n\
    if (code >= 97 && code <= 102) { return code - 87; }\n\
    if (code >= 65 && code <= 70) { return code - 55; }\n\
    throw new TypeError(\"Invalid hexadecimal character\");\n\
  }\n\
  function __ttunlov_hex_decode(encoded) {\n\
    if ((encoded.length & 1) !== 0) { throw new TypeError(\"Hexadecimal string has odd length\"); }\n\
    const decoded = new Uint8Array(encoded.length >>> 1);\n\
    for (let index = 0; index < decoded.length; index += 1) {\n\
      const offset = index << 1;\n\
      decoded[index] = (__ttunlov_hex_nibble(encoded.charCodeAt(offset)) << 4) | __ttunlov_hex_nibble(encoded.charCodeAt(offset + 1));\n\
    }\n\
    return decoded;\n\
  }\n\
  function __ttunlov_bytes_from_source(source) {\n\
    if (source instanceof ArrayBuffer) { return new Uint8Array(source); }\n\
    if (ArrayBuffer.isView(source)) { return new Uint8Array(source.buffer, source.byteOffset, source.byteLength); }\n\
    throw new TypeError(\"Expected BufferSource\");\n\
  }\n\
  function __ttunlov_create_disposable(onDispose) {\n\
    let isDisposed = false;\n\
    return {\n\
      get disposed() { return isDisposed; },\n\
      [Symbol.dispose]() {\n\
        if (isDisposed) { return; }\n\
        isDisposed = true;\n\
        onDispose();\n\
      },\n\
    };\n\
  }\n\
  function __ttunlov_dispatch_event(target, handlerOrEvent, maybeEvent) {\n\
    const hasExplicitHandler = maybeEvent !== undefined;\n\
    const event = hasExplicitHandler ? maybeEvent : handlerOrEvent;\n\
    const handler = hasExplicitHandler ? handlerOrEvent : target[\"on\" + event.type];\n\
    if (typeof handler === \"function\") { handler.call(target, event); }\n\
    return target.dispatchEvent(event);\n\
  }\n\
  function __ttunlov_run_async(action) {\n\
    try {\n\
      return Promise.resolve(action());\n\
    } catch (error) {\n\
      return Promise.reject(error);\n\
    }\n\
  }\n\
  function __ttunlov_define_global(target, name, value) {\n\
    Object.defineProperty(target, name, {\n\
      value: value,\n\
      configurable: true,\n\
      writable: true,\n\
      enumerable: false,\n\
    });\n\
  }\n\
  function __ttunlov_trigger_abort(signal, reason) {\n\
    if (signal.isAborted) { return; }\n\
    signal.isAborted = true;\n\
    signal.abortReason =\n\
      reason === undefined ? new DOMException(\"The operation was aborted\", \"AbortError\") : reason;\n\
    const abortEvent = new Event(\"abort\");\n\
    abortEvent.isTrusted = true;\n\
    if (typeof signal.onabort === \"function\") {\n\
      abortEvent.target = signal;\n\
      abortEvent.currentTarget = signal;\n\
      abortEvent.eventPhase = Event.AT_TARGET;\n\
      signal.onabort.call(signal, abortEvent);\n\
    }\n\
    signal.dispatchEvent(abortEvent);\n\
  }\n\
  function __ttunlov_read_abort_reason(signal) {\n\
    if (signal.reason !== undefined) { return signal.reason; }\n\
    return new DOMException(\"The operation was aborted\", \"AbortError\");\n\
  }\n\
  function __ttunlov_race_with_abort(promise, signal, onAbort) {\n\
    if (signal === undefined) { return promise; }\n\
    if (signal.aborted) { return Promise.reject(__ttunlov_read_abort_reason(signal)); }\n\
    let isSettled = false;\n\
    return new Promise(function (resolve, reject) {\n\
      function handleAbort() {\n\
        if (isSettled) { return; }\n\
        isSettled = true;\n\
        const reason = __ttunlov_read_abort_reason(signal);\n\
        if (typeof onAbort === \"function\") { onAbort(reason); }\n\
        reject(reason);\n\
      }\n\
      signal.addEventListener(\"abort\", handleAbort, { once: true });\n\
      promise\n\
        .then(function (resolvedValue) {\n\
          if (!isSettled) {\n\
            isSettled = true;\n\
            resolve(resolvedValue);\n\
          }\n\
        })\n\
        .catch(function (error) {\n\
          if (!isSettled) {\n\
            isSettled = true;\n\
            reject(error);\n\
          }\n\
        })\n\
        .finally(function () {\n\
          signal.removeEventListener(\"abort\", handleAbort);\n\
        });\n\
    });\n\
  }\n\
  function __ttunlov_create_entry_list(onChange) {\n\
    let entries = [];\n\
    function notify() {\n\
      if (typeof onChange === \"function\") { onChange(); }\n\
    }\n\
    return {\n\
      get size() { return entries.length; },\n\
      append: function (name, value) {\n\
        entries.push([String(name), value]);\n\
        notify();\n\
      },\n\
      delete: function (name, value) {\n\
        const targetKey = String(name);\n\
        const hasExpectedValue = value !== undefined;\n\
        entries = entries.filter(function (pair) {\n\
          if (pair[0] !== targetKey) { return true; }\n\
          if (hasExpectedValue && pair[1] !== value) { return true; }\n\
          return false;\n\
        });\n\
        notify();\n\
      },\n\
      get: function (name) {\n\
        const targetKey = String(name);\n\
        for (let index = 0; index < entries.length; index += 1) {\n\
          const entry = entries[index];\n\
          if (entry && entry[0] === targetKey) { return entry[1]; }\n\
        }\n\
        return null;\n\
      },\n\
      getAll: function (name) {\n\
        const targetKey = String(name);\n\
        const matches = [];\n\
        for (let index = 0; index < entries.length; index += 1) {\n\
          const entry = entries[index];\n\
          if (entry && entry[0] === targetKey) { matches.push(entry[1]); }\n\
        }\n\
        return matches;\n\
      },\n\
      has: function (name, value) {\n\
        const targetKey = String(name);\n\
        const hasExpectedValue = value !== undefined;\n\
        for (let index = 0; index < entries.length; index += 1) {\n\
          const entry = entries[index];\n\
          if (entry && entry[0] === targetKey && (!hasExpectedValue || entry[1] === value)) {\n\
            return true;\n\
          }\n\
        }\n\
        return false;\n\
      },\n\
      set: function (name, value) {\n\
        const targetKey = String(name);\n\
        let isReplaced = false;\n\
        const updated = [];\n\
        for (let index = 0; index < entries.length; index += 1) {\n\
          const entry = entries[index];\n\
          if (!entry) { continue; }\n\
          if (entry[0] === targetKey) {\n\
            if (!isReplaced) {\n\
              updated.push([targetKey, value]);\n\
              isReplaced = true;\n\
            }\n\
          } else {\n\
            updated.push(entry);\n\
          }\n\
        }\n\
        if (!isReplaced) { updated.push([targetKey, value]); }\n\
        entries = updated;\n\
        notify();\n\
      },\n\
      sort: function () {\n\
        const indexedEntries = entries.map(function (pair, originalIndex) {\n\
          return { key: pair[0], entryValue: pair[1], originalIndex: originalIndex };\n\
        });\n\
        indexedEntries.sort(function (leftEntry, rightEntry) {\n\
          if (leftEntry.key < rightEntry.key) { return -1; }\n\
          if (leftEntry.key > rightEntry.key) { return 1; }\n\
          return leftEntry.originalIndex - rightEntry.originalIndex;\n\
        });\n\
        entries = indexedEntries.map(function (indexedEntry) {\n\
          return [indexedEntry.key, indexedEntry.entryValue];\n\
        });\n\
        notify();\n\
      },\n\
      entries: function () {\n\
        return entries.slice()[Symbol.iterator]();\n\
      },\n\
      keys: function () {\n\
        return entries.map(function (entry) { return entry[0]; })[Symbol.iterator]();\n\
      },\n\
      values: function () {\n\
        return entries.map(function (entry) { return entry[1]; })[Symbol.iterator]();\n\
      },\n\
      forEach: function (callbackfn, thisArg, parent) {\n\
        for (let index = 0; index < entries.length; index += 1) {\n\
          const entry = entries[index];\n\
          if (entry) {\n\
            callbackfn.call(thisArg, entry[1], entry[0], parent);\n\
          }\n\
        }\n\
      },\n\
      snapshot: function () {\n\
        return entries.slice();\n\
      },\n\
    };\n\
  }\n\
  function __ttunlov_read_binary_into(channel, operation, payload, target) {\n\
    const mergedPayload = Object.assign({}, payload, { byteLength: target.byteLength });\n\
    const chunk = channel.callBinary(operation, mergedPayload);\n\
    target.set(chunk);\n\
    return chunk.byteLength;\n\
  }\n\
  function __ttunlov_write_binary_count(channel, operation, payload, bytes) {\n\
    return channel.callBinaryJSON(operation, payload, bytes).bytesWritten;\n\
  }\n\
  function __ttunlov_create_binary_readable_stream(channel, operation, payload, state, onCancel) {\n\
    let isCancelled = false;\n\
    return new ReadableStream({\n\
      pull: async function (controller) {\n\
        if (isCancelled || (state && (state.isClosed || state.isDisposed))) {\n\
          controller.close();\n\
          return;\n\
        }\n\
        const resultEvent = await channel.request(operation, payload);\n\
        if (isCancelled) { return; }\n\
        if (state && (state.isClosed || state.isDisposed)) {\n\
          controller.close();\n\
          return;\n\
        }\n\
        if (resultEvent.done === true) {\n\
          controller.close();\n\
          return;\n\
        }\n\
        controller.enqueue(__ttunlov_hex_decode(resultEvent.hex === undefined ? \"\" : resultEvent.hex));\n\
      },\n\
      cancel: async function () {\n\
        isCancelled = true;\n\
        if (onCancel !== undefined) { await onCancel(); }\n\
      },\n\
    });\n\
  }\n\
  function __ttunlov_create_binary_writable_stream(channel, writeOp, closeOp, payload, state, onAbort) {\n\
    return new WritableStream({\n\
      write: async function (chunk) {\n\
        if (state && (state.isClosed || state.isDisposed)) {\n\
          throw new Error(\"Stream is closed\");\n\
        }\n\
        const bytes = __ttunlov_bytes_from_source(chunk);\n\
        await channel.requestBinary(writeOp, payload, bytes);\n\
      },\n\
      close: async function () {\n\
        if (state && (state.isClosed || state.isDisposed)) { return; }\n\
        if (closeOp) {\n\
          await channel.request(closeOp, payload);\n\
        }\n\
      },\n\
      abort: async function () {\n\
        if (onAbort !== undefined) { await onAbort(); }\n\
      },\n\
    });\n\
  }\n\
  function __ttunlov_monotonic_ms(nativeBinding) {\n\
    if (nativeBinding !== undefined && nativeBinding !== null && typeof nativeBinding.web_core_monotonic_us === \"function\") {\n\
      return nativeBinding.web_core_monotonic_us() / 1000;\n\
    }\n\
    return Date.now();\n\
  }\n\
  function __ttunlov_create_pending_requests() {\n\
    let nextRequestId = 1;\n\
    const waiters = new Map();\n\
    return {\n\
      create: function () {\n\
        const requestId = nextRequestId;\n\
        nextRequestId += 1;\n\
        let resolveRequest;\n\
        let rejectRequest;\n\
        const promise = new Promise(function (resolve, reject) {\n\
          resolveRequest = resolve;\n\
          rejectRequest = reject;\n\
        });\n\
        waiters.set(requestId, { resolve: resolveRequest, reject: rejectRequest });\n\
        return { requestId: requestId, promise: promise };\n\
      },\n\
      resolve: function (requestId, value) {\n\
        const waiter = waiters.get(requestId);\n\
        if (waiter === undefined) { return false; }\n\
        waiters.delete(requestId);\n\
        waiter.resolve(value);\n\
        return true;\n\
      },\n\
      reject: function (requestId, error) {\n\
        const waiter = waiters.get(requestId);\n\
        if (waiter === undefined) { return false; }\n\
        waiters.delete(requestId);\n\
        waiter.reject(error);\n\
        return true;\n\
      },\n\
      delete: function (requestId) {\n\
        return waiters.delete(requestId);\n\
      },\n\
    };\n\
  }\n\
  function __ttunlov_create_pull_stream(pending, requestChunk, onCancel, StreamConstructor) {\n\
    const TargetStream = StreamConstructor === undefined ? ReadableStream : StreamConstructor;\n\
    return new TargetStream({\n\
      pull: async function (controller) {\n\
        const entry = pending.create();\n\
        const immediate = requestChunk(entry.requestId);\n\
        if (immediate && immediate.scheduled === false && immediate.done === true) {\n\
          pending.delete(entry.requestId);\n\
          controller.close();\n\
          return;\n\
        }\n\
        const chunkEvent = await entry.promise;\n\
        if (chunkEvent.done === true) {\n\
          controller.close();\n\
          return;\n\
        }\n\
        controller.enqueue(__ttunlov_hex_decode(chunkEvent.hex === undefined ? \"\" : chunkEvent.hex));\n\
      },\n\
      cancel: function () {\n\
        if (onCancel !== undefined) { onCancel(); }\n\
      },\n\
    });\n\
  }\n\
  function __ttunlov_reconstruct_error(errorName, message, errorConstructors, errorCode, fallbackError) {\n\
    if (errorConstructors !== undefined && Object.prototype.hasOwnProperty.call(errorConstructors, errorName)) {\n\
      const CustomError = errorConstructors[errorName];\n\
      if (typeof CustomError === \"function\") {\n\
        const instance = errorCode !== undefined ? new CustomError(message, { code: errorCode }) : new CustomError(message);\n\
        if (errorCode !== undefined && instance.code === undefined) { instance.code = errorCode; }\n\
        return instance;\n\
      }\n\
    }\n\
    if (errorName === \"TypeError\") { return new TypeError(message); }\n\
    if (errorName === \"RangeError\") { return new RangeError(message); }\n\
    if (errorName === \"SyntaxError\") { return new SyntaxError(message); }\n\
    if (typeof fallbackError === \"function\") { return fallbackError(errorName, message, errorCode); }\n\
    if (typeof DOMException === \"function\") { return new DOMException(message, errorName); }\n\
    return new Error(message);\n\
  }\n\
  function __ttunlov_create_host_channel(bridge, options) {\n\
    const opts = options === undefined ? {} : options;\n\
    const defaultErrorName = opts.defaultErrorName === undefined ? \"OperationError\" : opts.defaultErrorName;\n\
    const errorConstructors = opts.errorConstructors;\n\
    const fallbackError = opts.fallbackError;\n\
    const autoSettleRequests = opts.autoSettleRequests === true;\n\
    const drainOperation = opts.drainOperation === undefined ? \"drain_events\" : opts.drainOperation;\n\
    const pending = __ttunlov_create_pending_requests();\n\
    function unwrapEnvelope(rawResponse) {\n\
      const envelope = JSON.parse(rawResponse);\n\
      if (envelope.err !== undefined) {\n\
        const errorName = envelope.err.name || defaultErrorName;\n\
        const message = envelope.err.message || \"Host RPC failed\";\n\
        const errorCode = envelope.err.code;\n\
        throw __ttunlov_reconstruct_error(errorName, message, errorConstructors, errorCode, fallbackError);\n\
      }\n\
      return envelope.ok;\n\
    }\n\
    function call(operation, payload) {\n\
      if (bridge === undefined || bridge === null || typeof bridge.call !== \"function\") {\n\
        throw __ttunlov_reconstruct_error(defaultErrorName, \"Native host channel is unavailable\", errorConstructors, undefined, fallbackError);\n\
      }\n\
      const serialized = payload === undefined ? \"{}\" : JSON.stringify(payload);\n\
      return unwrapEnvelope(bridge.call(operation, serialized));\n\
    }\n\
    function callAsync(operation, payload) {\n\
      try {\n\
        return Promise.resolve(call(operation, payload));\n\
      } catch (error) {\n\
        return Promise.reject(error);\n\
      }\n\
    }\n\
    function callBinary(operation, payload, inputBytes) {\n\
      if (bridge === undefined || bridge === null || typeof bridge.callBinary !== \"function\") {\n\
        throw __ttunlov_reconstruct_error(defaultErrorName, \"Native binary host channel is unavailable\", errorConstructors, undefined, fallbackError);\n\
      }\n\
      const serialized = payload === undefined ? \"{}\" : JSON.stringify(payload);\n\
      try {\n\
        const buffer = inputBytes === undefined ? bridge.callBinary(operation, serialized) : bridge.callBinary(operation, serialized, inputBytes);\n\
        return new Uint8Array(buffer);\n\
      } catch (caughtError) {\n\
        if (caughtError instanceof Error && typeof caughtError.message === \"string\" && caughtError.message.startsWith(\"{\")) {\n\
          try {\n\
            const envelope = JSON.parse(caughtError.message);\n\
            if (envelope && envelope.err !== undefined) {\n\
              throw __ttunlov_reconstruct_error(envelope.err.name || defaultErrorName, envelope.err.message || \"Host binary RPC failed\", errorConstructors, envelope.err.code, fallbackError);\n\
            }\n\
          } catch (parsedError) {\n\
            if (parsedError !== caughtError && !(parsedError instanceof SyntaxError)) { throw parsedError; }\n\
          }\n\
        }\n\
        throw caughtError;\n\
      }\n\
    }\n\
    function callBinaryJSON(operation, payload, inputBytes) {\n\
      return JSON.parse(new TextDecoder().decode(callBinary(operation, payload, inputBytes)));\n\
    }\n\
    function request(operation, payload) {\n\
      const entry = pending.create();\n\
      const merged = Object.assign({}, payload === undefined ? {} : payload, { requestId: entry.requestId });\n\
      try {\n\
        call(operation, merged);\n\
      } catch (error) {\n\
        pending.delete(entry.requestId);\n\
        return Promise.reject(error);\n\
      }\n\
      return entry.promise;\n\
    }\n\
    function requestBinary(operation, payload, inputBytes) {\n\
      const entry = pending.create();\n\
      const merged = Object.assign({}, payload === undefined ? {} : payload, { requestId: entry.requestId });\n\
      try {\n\
        callBinary(operation, merged, inputBytes);\n\
      } catch (error) {\n\
        pending.delete(entry.requestId);\n\
        return Promise.reject(error);\n\
      }\n\
      return entry.promise;\n\
    }\n\
    function setCallback(handler) {\n\
      if (bridge === undefined || bridge === null || typeof bridge.setCallbackDispatcher !== \"function\") { return; }\n\
      bridge.setCallbackDispatcher(function (payloadJson) {\n\
        try {\n\
          const parsed = JSON.parse(payloadJson);\n\
          const result = handler(parsed);\n\
          return JSON.stringify({ ok: result === undefined ? null : result });\n\
        } catch (error) {\n\
          const errorName = error instanceof Error && error.name ? error.name : defaultErrorName;\n\
          const message = error instanceof Error ? error.message : String(error);\n\
          return JSON.stringify({ err: { name: errorName, message: message } });\n\
        }\n\
      });\n\
    }\n\
    function onEvents(handler) {\n\
      if (bridge === undefined || bridge === null || typeof bridge.setWake !== \"function\") { return; }\n\
      bridge.setWake(function () {\n\
        const events = call(drainOperation);\n\
        if (!Array.isArray(events)) { return; }\n\
        for (let index = 0; index < events.length; index += 1) {\n\
          const event = events[index];\n\
          if (autoSettleRequests && event && typeof event.requestId === \"number\") {\n\
            if (event.error !== undefined) {\n\
              const err = event.error;\n\
              pending.reject(\n\
                event.requestId,\n\
                __ttunlov_reconstruct_error(err.name || defaultErrorName, err.message || \"Host request failed\", errorConstructors, err.code, fallbackError)\n\
              );\n\
            } else {\n\
              pending.resolve(event.requestId, event);\n\
            }\n\
          }\n\
          if (typeof handler === \"function\") { handler(event); }\n\
        }\n\
      });\n\
    }\n\
    return {\n\
      call: call,\n\
      callAsync: callAsync,\n\
      callBinary: callBinary,\n\
      callBinaryJSON: callBinaryJSON,\n\
      request: request,\n\
      requestBinary: requestBinary,\n\
      resolveRequest: function (requestId, value) { return pending.resolve(requestId, value); },\n\
      rejectRequest: function (requestId, errorName, message, errorCode) {\n\
        return pending.reject(requestId, __ttunlov_reconstruct_error(errorName || defaultErrorName, message || \"Host request failed\", errorConstructors, errorCode, fallbackError));\n\
      },\n\
      setCallback: setCallback,\n\
      onEvents: onEvents,\n\
      reconstructError: function (errorName, message, errorCode) {\n\
        return __ttunlov_reconstruct_error(errorName || defaultErrorName, message || \"Host RPC failed\", errorConstructors, errorCode, fallbackError);\n\
      },\n\
    };\n\
  }\n\
  function __ttunlov_bind_host_channel(nativeBinding, prefix, options) {\n\
    const opts = options === undefined ? {} : options;\n\
    const callName = prefix + \"_call\";\n\
    const binaryCallName = prefix + \"_binary_call\";\n\
    const wakeProperty = opts.wakeProperty;\n\
    const bridge = nativeBinding === undefined || nativeBinding === null ? undefined : {\n\
      call: function (operation, payloadJson) {\n\
        return nativeBinding[callName](operation, payloadJson);\n\
      },\n\
      callBinary: typeof nativeBinding[binaryCallName] === \"function\"\n\
        ? function (operation, payloadJson, inputBytes) {\n\
            return nativeBinding[binaryCallName](operation, payloadJson, inputBytes);\n\
          }\n\
        : undefined,\n\
      setWake: wakeProperty !== undefined\n\
        ? function (handler) {\n\
            nativeBinding[wakeProperty] = handler;\n\
          }\n\
        : undefined,\n\
    };\n\
    return __ttunlov_create_host_channel(bridge, opts);\n\
  }\n";

/// Wraps bundled entry JavaScript inside the private `globalThis.__boot` closure,
/// injecting only the shims for `live_capabilities` and returning exact source-map offset metadata.
#[cfg(test)]
#[must_use]
pub(crate) fn wrap_boot_bundle_with_offsets(
    entry_js: &str,
    live_capabilities: &BTreeSet<CapabilityId>,
) -> BootBundle {
    wrap_multi_entry_boot_bundle_with_offsets(entry_js, &[], live_capabilities)
}

/// Wraps bundled main entry (`entryId = 0`) and static worker entries (`entryId = 1..N`)
/// inside the private `globalThis.__boot` closure, sharing live capability shims.
#[must_use]
pub fn wrap_multi_entry_boot_bundle_with_offsets(
    entry_js: &str,
    worker_entries_js: &[String],
    live_capabilities: &BTreeSet<CapabilityId>,
) -> BootBundle {
    let mut boot_source = String::from(
        "globalThis.__boot = async function (__native, entryId) {\n\
           delete globalThis.__boot;\n\
           let __ttunlov_wrap_fs_handle = null;\n\
           let __ttunlov_channels_codec = null;\n\
           let __ttunlov_ws_runtime = null;\n\
           let __ttunlov_wt_runtime = null;\n\
           let __ttunlov_rtc_runtime = null;\n",
    );
    let needs_shared_helpers = live_capabilities.iter().any(|capability| {
        !matches!(
            capability,
            CapabilityId::WebConsole | CapabilityId::JsBuiltins | CapabilityId::JsAsyncContext
        )
    });
    if needs_shared_helpers {
        boot_source.push_str(BOOT_SHARED_HELPERS);
    }

    for descriptor in REGISTERED_CAPABILITIES {
        if !live_capabilities.contains(&descriptor.id) {
            continue;
        }
        if let Some(bridge) = descriptor.bridge {
            append_bridge(&mut boot_source, bridge);
        }
    }

    for descriptor in REGISTERED_CAPABILITIES {
        if !live_capabilities.contains(&descriptor.id) {
            continue;
        }
        for shim in descriptor.shims {
            append_shim(&mut boot_source, (shim.js_loader)(), shim.init_call);
        }
    }

    boot_source.push_str("  const entries = [\n    async function () {\n");
    let entry_line_offset =
        u32::try_from(boot_source.bytes().filter(|&b| b == b'\n').count()).unwrap_or(0);
    let entry_col_offset: u32 = 6;

    for line in entry_js.lines() {
        let _ = writeln!(boot_source, "      {line}");
    }
    boot_source.push_str("    },\n");
    for worker_js in worker_entries_js {
        boot_source.push_str("    async function () {\n");
        for line in worker_js.lines() {
            let _ = writeln!(boot_source, "      {line}");
        }
        boot_source.push_str("    },\n");
    }
    boot_source.push_str(
        "  ];\n\
           const entry = entries[entryId];\n\
           if (typeof entry !== \"function\") {\n\
             throw new RangeError(\"Unknown ttunlov entryId: \" + String(entryId));\n\
           }\n\
           await entry();\n\
         };\n",
    );

    BootBundle {
        code: boot_source,
        entry_line_offset,
        entry_col_offset,
    }
}

fn append_bridge(boot_source: &mut String, bridge: BridgeDescriptor) {
    match bridge {
        BridgeDescriptor::Snippet(snippet) => {
            boot_source.push_str(snippet);
        }
        BridgeDescriptor::Object {
            bridge_name,
            rpc_method,
            binary_rpc_method,
            callback_dispatcher,
            wake_property,
            extra_methods,
            trailing_snippet,
        } => {
            let _ = writeln!(
                boot_source,
                "  const {bridge_name} = {{\n\
                   call: function (operation, payloadJson) {{\n\
                     return __native.{rpc_method}(operation, payloadJson);\n\
                   }},"
            );
            if let Some(binary_method) = binary_rpc_method {
                let _ = writeln!(
                    boot_source,
                    "    callBinary: function (operation, payloadJson, inputBytes) {{\n\
                       return __native.{binary_method}(operation, payloadJson, inputBytes);\n\
                     }},"
                );
            }
            if let Some(dispatcher_name) = callback_dispatcher {
                let _ = writeln!(
                    boot_source,
                    "    setCallbackDispatcher: function (handler) {{\n\
                       __native.{dispatcher_name} = handler;\n\
                     }},"
                );
            }
            if let Some(wake_name) = wake_property {
                let _ = writeln!(
                    boot_source,
                    "    setWake: function (handler) {{\n\
                       __native.{wake_name} = handler;\n\
                     }},"
                );
            }
            if !extra_methods.is_empty() {
                boot_source.push_str(extra_methods);
            }
            boot_source.push_str("  };\n");
            if let Some(snippet) = trailing_snippet {
                boot_source.push_str(snippet);
            }
        }
    }
}

#[cfg(test)]
#[path = "boot_tests.rs"]
mod tests;
