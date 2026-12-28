//! Two-domain capability liveness analyzer for link-time dead-code stripping.
//!
//! - **Domain 1 (Scoped `ttunlov:*` / `svelte/*` Tree-Shaking):** Consumes the surviving
//!   virtual module specifiers reported by Rolldown after tree-shaking with
//!   `HookSideEffects::False` and maps them to `crates/ttunlov_{net,io,runtime,ui}_*` units.
//! - **Domain 2 (OXC Semantic Free-Global Analysis):** Runs `oxc_semantic` on the
//!   post-tree-shake JavaScript bundle to inspect `root_unresolved_references`, static
//!   `globalThis.<prop>` / `globalThis["<prop>"]`, `Symbol.<prop>`, and `navigator.<prop>`
//!   member accesses while ignoring shadowed local bindings.
//! - **Conservative Fallback:** If surviving code indexes `globalThis[dynamicKey]` with a
//!   non-static key or passes `globalThis` as a first-class value, all registered Web and
//!   JS capability crates are conservatively marked live.

use std::collections::BTreeSet;

use oxc_allocator::Allocator;
use oxc_ast::AstKind;
use oxc_ast::ast::{ComputedMemberExpression, Expression, StaticMemberExpression, UnaryOperator};
use oxc_ast_visit::{Visit, walk};
use oxc_parser::Parser;
use oxc_semantic::{NodeId, ReferenceId, Semantic, SemanticBuilder};
use oxc_span::{GetSpan, SourceType, Span};

use crate::stdlib::{
    js_async_context_js, js_es2026_builtins_js, js_explicit_resource_management_js, js_intl_js,
    js_temporal_js, scoped_module_capability, web_blob_js, web_channels_js, web_compression_js,
    web_console_js, web_core_js, web_crypto_js, web_encoding_streams_js, web_fetch_js,
    web_filesystem_js, web_locks_js, web_navigator_js, web_performance_js, web_pickers_js,
    web_scheduling_js, web_storage_js, web_streams_js, web_timers_js, web_url_js,
    web_urlpattern_js, web_webrtc_js, web_websocket_js, web_webtransport_js,
};

/// Linkable native capability crate identifier.
#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub enum CapabilityId {
    /// `stdlib/web/core.ts` (pure JS capability; host bindings registered unconditionally in `ttunlov_host_runtime`).
    WebCore,
    /// `crates/ttunlov_web_console` (`ttunlov_register_web_console`).
    WebConsole,
    /// `stdlib/web/performance.ts` (pure JS capability; time origin registered unconditionally in `ttunlov_host_runtime`).
    WebPerformance,
    /// `stdlib/web/scheduling.ts` (pure JS capability backed by `ttunlov_web_timers` and `ttunlov_host_runtime`).
    WebScheduling,
    /// `crates/ttunlov_web_timers` (`ttunlov_register_web_timers`).
    WebTimers,
    /// `stdlib/web/streams.ts` (pure JS capability, no native crate).
    WebStreams,
    /// `stdlib/web/encoding_streams.ts` (pure JS capability, no native crate).
    WebEncoding,
    /// `crates/ttunlov_web_compression` (`ttunlov_register_web_compression`).
    WebCompression,
    /// `crates/ttunlov_web_blob` (`ttunlov_register_web_blob`).
    WebBlob,
    /// `crates/ttunlov_web_url` (`ttunlov_register_web_url`).
    WebUrl,
    /// `crates/ttunlov_web_urlpattern` (`ttunlov_register_web_urlpattern`).
    WebUrlPattern,
    /// `crates/ttunlov_web_crypto` (`ttunlov_register_web_crypto`).
    WebCrypto,
    /// `stdlib/js/async_context.ts` (TC39 `AsyncContext` pure JS capability, no native crate).
    JsAsyncContext,
    /// `stdlib/js/explicit_resource_management.ts` and `stdlib/js/es2026_builtins.ts` (pure JS capability, no native crate).
    JsBuiltins,
    /// `crates/ttunlov_js_temporal` (`ttunlov_register_js_temporal`).
    JsTemporal,
    /// `crates/ttunlov_js_intl` (`ttunlov_register_js_intl`).
    JsIntl,
    /// `crates/ttunlov_runtime_lifecycle` (`ttunlov_register_runtime_lifecycle`).
    RuntimeLifecycle,
    /// `stdlib/web/filesystem.ts` (pure JS capability backed by `ttunlov_io_filesystem`).
    WebFilesystem,
    /// Pure-TS File System Access pickers shim layered on `crates/ttunlov_ui_dialogs` and `WebFilesystem`.
    WebPickers,
    /// `crates/ttunlov_io_ffi` (`ttunlov_register_io_ffi`).
    IoFfi,
    /// `crates/ttunlov_io_filesystem` (`ttunlov_register_io_filesystem`).
    IoFilesystem,
    /// `crates/ttunlov_io_embedded` (`ttunlov_register_io_embedded`).
    IoEmbedded,
    /// `crates/ttunlov_io_shell` (`ttunlov_register_io_shell`).
    IoShell,
    /// `crates/ttunlov_platform_environment` (`ttunlov_register_platform_environment`).
    PlatformEnvironment,
    /// `crates/ttunlov_platform_operating_system` (`ttunlov_register_platform_operating_system`).
    PlatformOperatingSystem,
    /// `crates/ttunlov_platform_path` (`ttunlov_register_platform_path`).
    PlatformPath,
    /// `crates/ttunlov_runtime_process` (`ttunlov_register_runtime_process`).
    RuntimeProcess,
    /// `crates/ttunlov_web_storage` (`ttunlov_register_web_storage`).
    WebStorage,
    /// `crates/ttunlov_web_storage` (`ttunlov_register_web_cache`).
    WebCache,
    /// `crates/ttunlov_web_channels` (`ttunlov_register_web_channels`).
    WebChannels,
    /// `crates/ttunlov_runtime_concurrency` (`ttunlov_register_runtime_concurrency`).
    RuntimeConcurrency,
    /// `crates/ttunlov_text_highlight` (`ttunlov_register_text_highlight`).
    TextHighlight,
    /// `crates/ttunlov_compiler` (`ttunlov_register_toolchain_bundling`).
    ToolchainBundling,
    /// `crates/ttunlov_compiler` (`ttunlov_register_toolchain_compiling`).
    ToolchainCompiling,
    /// `crates/ttunlov_formatter` (`ttunlov_register_toolchain_format`).
    ToolchainFormat,
    /// `crates/ttunlov_linter` (`ttunlov_register_toolchain_lint`).
    ToolchainLint,
    /// `crates/ttunlov_toolchain_bridge` (`ttunlov_register_toolchain_packaging`).
    ToolchainPackaging,
    /// `crates/ttunlov_toolchain_bridge` (`ttunlov_register_toolchain_signing`).
    ToolchainSigning,
    /// `crates/ttunlov_api_reference` (`ttunlov_register_toolchain_symbols`).
    ToolchainSymbols,
    /// `crates/ttunlov_compiler` (`ttunlov_register_toolchain_typechecking`).
    ToolchainTypechecking,
    /// `crates/ttunlov_web_locks` (`ttunlov_register_web_locks`).
    WebLocks,
    /// `crates/ttunlov_web_navigator` (`ttunlov_register_web_navigator`).
    WebNavigator,
    /// `crates/ttunlov_net_tls` (linked transitively for TLS configs; no host RPC channel).
    NetTls,
    /// `crates/ttunlov_net_tcp` (`ttunlov_register_net_tcp`).
    NetTcp,
    /// `crates/ttunlov_net_unix` (`ttunlov_register_net_unix`).
    NetUnix,
    /// `crates/ttunlov_net_udp` (`ttunlov_register_net_udp`).
    NetUdp,
    /// `crates/ttunlov_net_quic` (`ttunlov_register_net_quic`).
    NetQuic,
    /// `crates/ttunlov_web_fetch` (`ttunlov_register_web_fetch`).
    WebFetch,
    /// `crates/ttunlov_net_http` (`ttunlov_register_net_http`).
    NetHttp,
    /// `crates/ttunlov_web_websocket` (`ttunlov_register_web_websocket`).
    WebWebSocket,
    /// `crates/ttunlov_net_websocket` (`ttunlov_register_net_websocket`).
    NetWebSocket,
    /// `crates/ttunlov_web_webtransport` (`ttunlov_register_web_webtransport`).
    WebWebTransport,
    /// `crates/ttunlov_net_webtransport` (`ttunlov_register_net_webtransport`).
    NetWebTransport,
    /// `crates/ttunlov_web_webrtc` (`ttunlov_register_web_webrtc`).
    WebWebRtc,
    /// `crates/ttunlov_net_webrtc` (`ttunlov_register_net_webrtc`).
    NetWebRtc,
    /// `crates/ttunlov_ui_window` (`ttunlov_register_ui_window`, `ttunlov_ui_window_main_loop`).
    UiWindow,
    /// `crates/ttunlov_ui_display` (`ttunlov_register_ui_display`).
    UiDisplay,
    /// `crates/ttunlov_ui_theme` (`ttunlov_register_ui_theme`).
    UiTheme,
    /// `crates/ttunlov_ui_dialogs` (`ttunlov_register_ui_dialogs`).
    UiDialogs,
    /// `crates/ttunlov_ui_tray` (`ttunlov_register_ui_tray`).
    UiTray,
}

impl CapabilityId {
    /// Returns `true` if this capability executes purely synchronously and does not require the
    /// async Tokio runtime, event loop, UI main loop, or toolchain bridge in release builds.
    #[must_use]
    pub const fn is_sync_only(self) -> bool {
        match self {
            Self::WebConsole
            | Self::WebUrl
            | Self::WebUrlPattern
            | Self::WebBlob
            | Self::WebCompression
            | Self::WebCrypto
            | Self::WebStorage
            | Self::WebCache
            | Self::JsAsyncContext
            | Self::JsTemporal
            | Self::JsIntl
            | Self::IoEmbedded
            | Self::PlatformEnvironment
            | Self::PlatformOperatingSystem
            | Self::PlatformPath
            | Self::RuntimeProcess
            | Self::TextHighlight => true,
            Self::WebCore
            | Self::WebPerformance
            | Self::WebScheduling
            | Self::WebTimers
            | Self::WebStreams
            | Self::WebEncoding
            | Self::JsBuiltins
            | Self::RuntimeLifecycle
            | Self::WebFilesystem
            | Self::WebPickers
            | Self::IoFfi
            | Self::IoFilesystem
            | Self::IoShell
            | Self::WebChannels
            | Self::RuntimeConcurrency
            | Self::ToolchainBundling
            | Self::ToolchainCompiling
            | Self::ToolchainFormat
            | Self::ToolchainLint
            | Self::ToolchainPackaging
            | Self::ToolchainSigning
            | Self::ToolchainSymbols
            | Self::ToolchainTypechecking
            | Self::WebLocks
            | Self::WebNavigator
            | Self::NetTls
            | Self::NetTcp
            | Self::NetUnix
            | Self::NetUdp
            | Self::NetQuic
            | Self::WebFetch
            | Self::NetHttp
            | Self::WebWebSocket
            | Self::NetWebSocket
            | Self::WebWebTransport
            | Self::NetWebTransport
            | Self::WebWebRtc
            | Self::NetWebRtc
            | Self::UiWindow
            | Self::UiDisplay
            | Self::UiTheme
            | Self::UiDialogs
            | Self::UiTray => false,
        }
    }
}

/// Architectural domain of a native capability crate.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum CapabilityDomain {
    /// Ambient Web API capability (`crates/ttunlov_web_*`).
    Web,
    /// Ambient ECMAScript built-in capability (`crates/ttunlov_js_*`).
    Js,
    /// Explicitly imported `ttunlov:*` / `svelte/*` capability (`crates/ttunlov_{net,io,runtime,ui}_*`).
    Scoped,
}

/// Single embedded JavaScript shim and its initialization statement inside `__boot`.
#[derive(Clone, Copy)]
pub(crate) struct ShimDescriptor {
    /// Loader returning the transpiled, cached JavaScript shim source.
    pub js_loader: fn() -> &'static str,
    /// JavaScript statement executed immediately after the shim function definition.
    pub init_call: &'static str,
}

/// Declarative JavaScript bridge emitted inside `__boot` when a capability is live.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum BridgeDescriptor {
    /// Emits a raw JS statement snippet inside `__boot`.
    Snippet(&'static str),
    /// Emits `const <bridge_name> = { call, [callBinary], [setCallbackDispatcher], [setWake], [<extra_methods>] };` plus optional trailing JS.
    Object {
        /// Local `const` identifier bound inside `__boot` (for example `__ttunlov_net_tcp_bridge`).
        bridge_name: &'static str,
        /// Native RPC method name on `__native` (for example `net_tcp_call`).
        rpc_method: &'static str,
        /// Optional native binary RPC method name on `__native` (for example `net_tcp_binary_call`).
        binary_rpc_method: Option<&'static str>,
        /// Optional callback dispatcher property on `__native` (for example `__dispatch_io_ffi_callback`).
        callback_dispatcher: Option<&'static str>,
        /// Optional wake dispatcher property on `__native` (for example `__dispatch_net_tcp_event`).
        wake_property: Option<&'static str>,
        /// Additional object literal method definitions appended after `call`/`callBinary`/`setCallbackDispatcher`/`setWake`.
        extra_methods: &'static str,
        /// Optional standalone statement appended immediately after the bridge object.
        trailing_snippet: Option<&'static str>,
    },
}

/// Static descriptor for a registered native capability crate.
#[derive(Clone, Copy)]
pub(crate) struct CapabilityDescriptor {
    /// Unique capability identifier.
    pub id: CapabilityId,
    /// C ABI registration symbol emitted into `app_config.c` (`None` for pure-TS shims).
    pub register_symbol: Option<&'static str>,
    /// Capability domain (used for conservative Web/JS fallback).
    pub domain: CapabilityDomain,
    /// Capabilities transitively implied when this capability is live.
    pub implies: &'static [CapabilityId],
    /// Embedded JS shims injected inside `__boot` when this capability is live.
    pub shims: &'static [ShimDescriptor],
    /// Optional JS bridge binding injected inside `__boot` when this capability is live.
    pub bridge: Option<BridgeDescriptor>,
}

macro_rules! capability_entry {
    // Native ambient Web/JS capability with one embedded JS shim.
    (
        ambient $id:ident, $domain:ident, $slug:literal,
        implies: [$($dep:ident),* $(,)?],
        shim: $loader:ident => $init:literal $(,)?
    ) => {
        CapabilityDescriptor {
            id: CapabilityId::$id,
            register_symbol: Some(concat!("ttunlov_register_", $slug)),
            domain: CapabilityDomain::$domain,
            implies: &[$(CapabilityId::$dep),*],
            shims: &[ShimDescriptor {
                js_loader: $loader,
                init_call: $init,
            }],
            bridge: None,
        }
    };
    // Pure-TypeScript ambient capability with no native crate.
    (
        pure_ts $id:ident, $domain:ident,
        implies: [$($dep:ident),* $(,)?],
        shims: [$($loader:ident => $init:literal),+ $(,)?] $(,)?
    ) => {
        CapabilityDescriptor {
            id: CapabilityId::$id,
            register_symbol: None,
            domain: CapabilityDomain::$domain,
            implies: &[$(CapabilityId::$dep),*],
            shims: &[$(ShimDescriptor {
                js_loader: $loader,
                init_call: $init,
            }),+],
            bridge: None,
        }
    };
    // Scoped native capability with an explicit bridge descriptor (or `None`).
    (
        scoped $id:ident, $slug:literal,
        implies: [$($dep:ident),* $(,)?],
        bridge: $bridge:expr $(,)?
    ) => {
        CapabilityDescriptor {
            id: CapabilityId::$id,
            register_symbol: Some(concat!("ttunlov_register_", $slug)),
            domain: CapabilityDomain::Scoped,
            implies: &[$(CapabilityId::$dep),*],
            shims: &[],
            bridge: $bridge,
        }
    };
    // Scoped native capability using the standard `{ call, setWake }` bridge layout.
    (
        scoped_bridge $id:ident, $slug:literal,
        implies: [$($dep:ident),* $(,)?] $(,)?
    ) => {
        capability_entry!(
            scoped $id, $slug,
            implies: [$($dep),*],
            bridge: Some(BridgeDescriptor::Object {
                bridge_name: concat!("__ttunlov_", $slug, "_bridge"),
                rpc_method: concat!($slug, "_call"),
                binary_rpc_method: None,
                callback_dispatcher: None,
                wake_property: Some(concat!("__dispatch_", $slug, "_event")),
                extra_methods: "",
                trailing_snippet: None,
            })
        )
    };
    // Scoped native capability using an object bridge with optional binary, callback, wake, extra methods, or trailing snippet.
    (
        scoped_object $id:ident, $slug:literal,
        implies: [$($dep:ident),* $(,)?]
        $(, binary: $has_binary:tt)?
        $(, callback: $has_callback:tt)?
        $(, wake: $has_wake:tt)?
        $(, extra: $extra:literal)?
        $(, trailing: $trailing:expr)?
        $(,)?
    ) => {
        capability_entry!(
            scoped $id, $slug,
            implies: [$($dep),*],
            bridge: Some(BridgeDescriptor::Object {
                bridge_name: concat!("__ttunlov_", $slug, "_bridge"),
                rpc_method: concat!($slug, "_call"),
                binary_rpc_method: capability_entry!(@binary $($has_binary,)? $slug),
                callback_dispatcher: capability_entry!(@callback $($has_callback,)? $slug),
                wake_property: capability_entry!(@wake $($has_wake,)? $slug),
                extra_methods: capability_entry!(@extra $($extra)?),
                trailing_snippet: capability_entry!(@trailing $($trailing)?),
            })
        )
    };
    (@binary true, $slug:literal) => {
        Some(concat!($slug, "_binary_call"))
    };
    (@binary $slug:literal) => {
        None
    };
    (@callback true, $slug:literal) => {
        Some(concat!("__dispatch_", $slug, "_callback"))
    };
    (@callback $slug:literal) => {
        None
    };
    (@wake true, $slug:literal) => {
        Some(concat!("__dispatch_", $slug, "_event"))
    };
    (@wake false, $slug:literal) => {
        None
    };
    (@wake $slug:literal) => {
        None
    };
    (@extra $extra:literal) => {
        $extra
    };
    (@extra) => {
        ""
    };
    (@trailing $trailing:expr) => {
        $trailing
    };
    (@trailing) => {
        None
    };
}

/// All currently linked native capability crates in the workspace.
///
/// Acts as the single source of truth for `app_config.c` registration order, transitive
/// capability dependencies, `__boot` shim injection, and `__boot` JS bridge emission.
pub(crate) const REGISTERED_CAPABILITIES: &[CapabilityDescriptor] = &[
    capability_entry!(pure_ts WebCore, Web, implies: [], shims: [web_core_js => "installWebCore(__native);"]),
    capability_entry!(ambient WebConsole, Web, "web_console", implies: [], shim: web_console_js => "installConsole(__native);"),
    capability_entry!(pure_ts WebPerformance, Web, implies: [], shims: [web_performance_js => "installPerformance(__native);"]),
    // `TaskSignal` extends `AbortSignal` and `TaskPriorityChangeEvent` extends `Event`.
    capability_entry!(pure_ts WebScheduling, Web, implies: [WebCore, WebTimers], shims: [web_scheduling_js => "installScheduling(__native);"]),
    capability_entry!(ambient WebTimers, Web, "web_timers", implies: [], shim: web_timers_js => "installTimers(__native);"),
    capability_entry!(pure_ts WebStreams, Web, implies: [WebCore], shims: [web_streams_js => "installStreams();"]),
    capability_entry!(pure_ts WebEncoding, Web, implies: [WebStreams], shims: [web_encoding_streams_js => "installEncodingStreams();"]),
    CapabilityDescriptor {
        id: CapabilityId::WebCompression,
        register_symbol: Some("ttunlov_register_web_compression"),
        domain: CapabilityDomain::Web,
        implies: &[CapabilityId::WebStreams],
        shims: &[ShimDescriptor {
            js_loader: web_compression_js,
            init_call: "installCompressionStreams(__native);",
        }],
        bridge: Some(BridgeDescriptor::Object {
            bridge_name: "__ttunlov_web_compression_bridge",
            rpc_method: "web_compression_call",
            binary_rpc_method: Some("web_compression_binary_call"),
            callback_dispatcher: None,
            wake_property: None,
            extra_methods: "",
            trailing_snippet: None,
        }),
    },
    capability_entry!(ambient WebBlob, Web, "web_blob", implies: [WebStreams, WebCore], shim: web_blob_js => "installBlob(__native);"),
    capability_entry!(ambient WebUrl, Web, "web_url", implies: [WebBlob], shim: web_url_js => "installURL(__native);"),
    capability_entry!(ambient WebUrlPattern, Web, "web_urlpattern", implies: [], shim: web_urlpattern_js => "installURLPattern(__native);"),
    // `crypto.getRandomValues` and `crypto.subtle` reject with `DOMException`.
    // Also exposes `__ttunlov_web_crypto_bridge` for `ttunlov:crypto/*` streaming operations.
    CapabilityDescriptor {
        id: CapabilityId::WebCrypto,
        register_symbol: Some("ttunlov_register_web_crypto"),
        domain: CapabilityDomain::Web,
        implies: &[CapabilityId::WebCore],
        shims: &[ShimDescriptor {
            js_loader: web_crypto_js,
            init_call: "installCrypto(__native);",
        }],
        bridge: Some(BridgeDescriptor::Object {
            bridge_name: "__ttunlov_web_crypto_bridge",
            rpc_method: "web_crypto_call",
            binary_rpc_method: Some("web_crypto_binary_call"),
            callback_dispatcher: None,
            wake_property: None,
            extra_methods: "",
            trailing_snippet: None,
        }),
    },
    capability_entry!(
        pure_ts JsAsyncContext, Js,
        implies: [],
        shims: [
            js_async_context_js => "installAsyncContext();",
        ]
    ),
    capability_entry!(
        pure_ts JsBuiltins, Js,
        implies: [],
        shims: [
            js_explicit_resource_management_js => "installExplicitResourceManagement();",
            js_es2026_builtins_js => "installES2026Builtins();",
        ]
    ),
    capability_entry!(ambient JsTemporal, Js, "js_temporal", implies: [], shim: js_temporal_js => "installTemporal(__native);"),
    capability_entry!(ambient JsIntl, Js, "js_intl", implies: [], shim: js_intl_js => "installIntl(__native);"),
    capability_entry!(
        scoped_object RuntimeLifecycle, "runtime_lifecycle",
        implies: [JsBuiltins],
        extra: "\
    setBeforeExitDispatcher: function (dispatcher) {\n\
      __native.__dispatch_before_exit = dispatcher;\n\
    },\n\
    setExitDispatcher: function (dispatcher) {\n\
      __native.__dispatch_exit = dispatcher;\n\
    },\n\
    setSignalDispatcher: function (dispatcher) {\n\
      __native.__dispatch_signal = dispatcher;\n\
    },\n\
    setSuspendDispatcher: function (dispatcher) {\n\
      __native.__dispatch_suspend = dispatcher;\n\
    },\n\
    setResumeDispatcher: function (dispatcher) {\n\
      __native.__dispatch_resume = dispatcher;\n\
    },\n\
    setMemoryWarningDispatcher: function (dispatcher) {\n\
      __native.__dispatch_memory_warning = dispatcher;\n\
    },\n"
    ),
    capability_entry!(
        pure_ts WebFilesystem, Web,
        implies: [IoFilesystem, PlatformOperatingSystem, WebStreams, WebEncoding, WebBlob, WebCore, WebTimers],
        shims: [web_filesystem_js => "__ttunlov_wrap_fs_handle = installFilesystem(__native);"]
    ),
    // Pickers reuse `FileSystemFileHandle`/`FileSystemDirectoryHandle` (`__ttunlov_wrap_fs_handle`)
    // and native OS file/directory picker RPCs in `crates/ttunlov_ui_dialogs`.
    capability_entry!(
        pure_ts WebPickers, Web,
        implies: [WebFilesystem, UiDialogs],
        shims: [web_pickers_js => "installWebPickers(__native, __ttunlov_wrap_fs_handle);"]
    ),
    capability_entry!(
        scoped IoFilesystem, "io_filesystem",
        implies: [WebStreams, WebEncoding],
        bridge: Some(BridgeDescriptor::Object {
            bridge_name: "__ttunlov_io_filesystem_bridge",
            rpc_method: "io_filesystem_call",
            binary_rpc_method: Some("io_filesystem_binary_call"),
            callback_dispatcher: None,
            wake_property: None,
            extra_methods: "\
    registerObserverWake: function (observerId, handler) {\n\
      let handlers = globalThis.__ttunlov_fs_observer_handlers;\n\
      if (!(handlers instanceof Map)) {\n\
        handlers = new Map();\n\
        globalThis.__ttunlov_fs_observer_handlers = handlers;\n\
      }\n\
      handlers.set(observerId, handler);\n\
      __native.__ttunlov_filesystem_observer_wake = function (dispatchedObserverId) {\n\
        const registered = handlers.get(dispatchedObserverId);\n\
        if (typeof registered === \"function\") { registered(); }\n\
      };\n\
    },\n\
    unregisterObserverWake: function (observerId) {\n\
      const handlers = globalThis.__ttunlov_fs_observer_handlers;\n\
      if (handlers instanceof Map) {\n\
        handlers.delete(observerId);\n\
      }\n\
    },\n",
            trailing_snippet: None,
        })
    ),
    capability_entry!(
        scoped IoEmbedded, "io_embedded",
        implies: [WebStreams, WebEncoding],
        bridge: Some(BridgeDescriptor::Snippet(
            "  const __ttunlov_io_embedded_archive = __native.io_embedded_archive;\n"
        ))
    ),
    CapabilityDescriptor {
        id: CapabilityId::WebStorage,
        register_symbol: Some("ttunlov_register_web_storage"),
        domain: CapabilityDomain::Web,
        implies: &[CapabilityId::WebCore, CapabilityId::WebTimers],
        shims: &[ShimDescriptor {
            js_loader: web_storage_js,
            init_call: "installStorage(__native);",
        }],
        bridge: Some(BridgeDescriptor::Object {
            bridge_name: "__ttunlov_web_storage_bridge",
            rpc_method: "web_storage_call",
            binary_rpc_method: None,
            callback_dispatcher: None,
            wake_property: None,
            extra_methods: "",
            trailing_snippet: None,
        }),
    },
    CapabilityDescriptor {
        id: CapabilityId::WebCache,
        register_symbol: Some("ttunlov_register_web_cache"),
        domain: CapabilityDomain::Web,
        implies: &[CapabilityId::WebCore, CapabilityId::WebFetch],
        shims: &[],
        bridge: None,
    },
    CapabilityDescriptor {
        id: CapabilityId::WebChannels,
        register_symbol: Some("ttunlov_register_web_channels"),
        domain: CapabilityDomain::Web,
        implies: &[CapabilityId::WebCore, CapabilityId::WebTimers],
        shims: &[ShimDescriptor {
            js_loader: web_channels_js,
            init_call: "__ttunlov_channels_codec = installChannels(__native);",
        }],
        bridge: Some(BridgeDescriptor::Object {
            bridge_name: "__ttunlov_web_channels_bridge",
            rpc_method: "web_channels_call",
            binary_rpc_method: None,
            callback_dispatcher: None,
            wake_property: None,
            extra_methods: "\
    setPortWake: function (handler) {\n\
      __native.__ttunlov_channels_port_wake = handler;\n\
    },\n\
    setBroadcastWake: function (handler) {\n\
      __native.__ttunlov_channels_broadcast_wake = handler;\n\
    },\n",
            trailing_snippet: None,
        }),
    },
    capability_entry!(
        scoped_object RuntimeConcurrency, "runtime_concurrency",
        implies: [WebChannels, JsBuiltins, WebTimers],
        extra: "\
    isWorker: function () {\n\
      return typeof entryId === \"number\" && entryId >= 1;\n\
    },\n\
    encode: function (value, transfer) {\n\
      return __ttunlov_channels_codec.encode(value, transfer);\n\
    },\n\
    decode: function (encodedJson) {\n\
      return __ttunlov_channels_codec.decode(encodedJson);\n\
    },\n\
    setWorkerWake: function (handler) {\n\
      __native.__ttunlov_concurrency_worker_wake = handler;\n\
    },\n\
    setChildWake: function (handler) {\n\
      __native.__ttunlov_concurrency_child_wake = handler;\n\
    },\n"
    ),
    capability_entry!(scoped_object TextHighlight, "text_highlight", implies: [JsBuiltins]),
    capability_entry!(scoped_object ToolchainBundling, "toolchain_bundling", implies: []),
    capability_entry!(scoped_object ToolchainCompiling, "toolchain_compiling", implies: []),
    capability_entry!(scoped_object ToolchainFormat, "toolchain_format", implies: []),
    capability_entry!(scoped_object ToolchainLint, "toolchain_lint", implies: []),
    capability_entry!(scoped_object ToolchainPackaging, "toolchain_packaging", implies: []),
    capability_entry!(scoped_object ToolchainSigning, "toolchain_signing", implies: []),
    capability_entry!(scoped_object ToolchainSymbols, "toolchain_symbols", implies: []),
    capability_entry!(scoped_object ToolchainTypechecking, "toolchain_typechecking", implies: []),
    capability_entry!(scoped_object IoFfi, "io_ffi", implies: [JsBuiltins], binary: true, callback: true, wake: true),
    capability_entry!(scoped_object IoShell, "io_shell", implies: [WebStreams, WebCore, JsBuiltins], binary: true, wake: true),
    capability_entry!(scoped_object PlatformEnvironment, "platform_environment", implies: []),
    capability_entry!(scoped_object PlatformOperatingSystem, "platform_operating_system", implies: []),
    capability_entry!(scoped_object PlatformPath, "platform_path", implies: []),
    capability_entry!(scoped_object RuntimeProcess, "runtime_process", implies: []),
    CapabilityDescriptor {
        id: CapabilityId::WebLocks,
        register_symbol: Some("ttunlov_register_web_locks"),
        domain: CapabilityDomain::Web,
        implies: &[CapabilityId::WebCore, CapabilityId::WebTimers],
        shims: &[ShimDescriptor {
            js_loader: web_locks_js,
            init_call: "installWebLocks(__native);",
        }],
        bridge: Some(BridgeDescriptor::Object {
            bridge_name: "__ttunlov_web_locks_bridge",
            rpc_method: "web_locks_call",
            binary_rpc_method: None,
            callback_dispatcher: None,
            wake_property: Some("__ttunlov_web_locks_wake"),
            extra_methods: "",
            trailing_snippet: None,
        }),
    },
    // `Notification`, `Clipboard`, `WakeLockSentinel`, and `BatteryManager` extend `EventTarget`.
    capability_entry!(ambient WebNavigator, Web, "web_navigator", implies: [WebCore], shim: web_navigator_js => "installWebNavigator(__native);"),
    CapabilityDescriptor {
        id: CapabilityId::NetTls,
        register_symbol: None,
        domain: CapabilityDomain::Scoped,
        implies: &[],
        shims: &[],
        bridge: None,
    },
    capability_entry!(scoped_object NetTcp, "net_tcp", implies: [NetTls, WebStreams, JsBuiltins, WebCore], binary: true, wake: true),
    capability_entry!(scoped_object NetUnix, "net_unix", implies: [WebStreams, WebEncoding], binary: true, wake: true),
    capability_entry!(scoped_object NetUdp, "net_udp", implies: [JsBuiltins, WebCore], binary: true, wake: true),
    capability_entry!(scoped_object NetQuic, "net_quic", implies: [NetTls, WebStreams, JsBuiltins, WebCore], binary: true, wake: true),
    capability_entry!(ambient WebFetch, Web, "web_fetch", implies: [WebStreams, WebBlob, WebUrl, WebCore, WebTimers], shim: web_fetch_js => "installFetch(__native);"),
    capability_entry!(scoped_object NetHttp, "net_http", implies: [NetTls, WebFetch, JsBuiltins], binary: true, wake: true),
    capability_entry!(ambient WebWebSocket, Web, "web_websocket", implies: [WebCore, WebCrypto, WebStreams, WebBlob, WebUrl, WebTimers], shim: web_websocket_js => "__ttunlov_ws_runtime = installWebSocket(__native);"),
    capability_entry!(
        scoped_object NetWebSocket, "net_websocket",
        implies: [NetHttp, WebWebSocket, WebFetch],
        binary: true,
        wake: true,
        extra: "\
    attachServerSocket: function (url, protocol, callRpc, callBinary, socketId) {\n\
      return __ttunlov_ws_runtime.attachServerSocket(url, protocol, callRpc, callBinary, socketId);\n\
    },\n\
    dispatchEvents: function (callRpc, socketMap) {\n\
      __ttunlov_ws_runtime.dispatchEventsForBridge(callRpc, socketMap);\n\
    },\n"
    ),
    capability_entry!(ambient WebWebTransport, Web, "web_webtransport", implies: [WebCore, WebStreams, WebUrl, WebTimers], shim: web_webtransport_js => "__ttunlov_wt_runtime = installWebTransport(__native);"),
    capability_entry!(
        scoped_object NetWebTransport, "net_webtransport",
        implies: [NetHttp, WebWebTransport, WebFetch],
        binary: true,
        wake: true,
        extra: "\
    attachServerTransport: function (callRpc, callBinary, transportId, maxDatagramSize, registerHandle) {\n\
      return __ttunlov_wt_runtime.attachServerTransport(callRpc, callBinary, transportId, maxDatagramSize, registerHandle);\n\
    },\n\
    dispatchEvents: function (callRpc, transportMap) {\n\
      __ttunlov_wt_runtime.dispatchEventsForBridge(callRpc, transportMap);\n\
    },\n"
    ),
    capability_entry!(ambient WebWebRtc, Web, "web_webrtc", implies: [WebCore, WebBlob, WebTimers], shim: web_webrtc_js => "__ttunlov_rtc_runtime = installWebRTC(__native);"),
    capability_entry!(
        scoped_object NetWebRtc, "net_webrtc",
        implies: [WebWebRtc, JsBuiltins],
        binary: true,
        wake: true,
        extra: "\
    attachServerPeer: function (callRpc, callBinary, serverId, peerId, registerHandle) {\n\
      return __ttunlov_rtc_runtime.attachServerPeer(callRpc, callBinary, serverId, peerId, registerHandle);\n\
    },\n\
    dispatchEvents: function (callRpc, peerMap) {\n\
      __ttunlov_rtc_runtime.dispatchEventsForBridge(callRpc, peerMap);\n\
    },\n"
    ),
    capability_entry!(
        scoped_object UiWindow, "ui_window",
        implies: [WebBlob, WebUrl, WebCore, WebScheduling, JsBuiltins],
        wake: true,
        trailing: Some(
            "  globalThis.__ttunlov_register_component_css = function (cssText) {\n\
     return typeof __native.ui_register_component_css === \"function\"\n\
       ? __native.ui_register_component_css(cssText)\n\
       : 0;\n\
    };\n",
        )
    ),
    capability_entry!(scoped_bridge UiDisplay, "ui_display", implies: [JsBuiltins]),
    capability_entry!(scoped_bridge UiTheme, "ui_theme", implies: [JsBuiltins]),
    capability_entry!(scoped_object UiDialogs, "ui_dialogs", implies: [JsBuiltins]),
    capability_entry!(scoped_object UiTray, "ui_tray", implies: [JsBuiltins], binary: true, wake: true),
];

/// Mapping from an unresolved global identifier (or `globalThis.<name>`) to a native capability.
const GLOBAL_CAPABILITY_TABLE: &[(&str, CapabilityId)] = &[
    ("EventTarget", CapabilityId::WebCore),
    ("Event", CapabilityId::WebCore),
    ("CustomEvent", CapabilityId::WebCore),
    ("ErrorEvent", CapabilityId::WebCore),
    ("PromiseRejectionEvent", CapabilityId::WebCore),
    ("ProgressEvent", CapabilityId::WebCore),
    ("CloseEvent", CapabilityId::WebCore),
    ("MessageEvent", CapabilityId::WebCore),
    ("StorageEvent", CapabilityId::WebStorage),
    ("DOMException", CapabilityId::WebCore),
    ("reportError", CapabilityId::WebCore),
    ("atob", CapabilityId::WebCore),
    ("btoa", CapabilityId::WebCore),
    ("AbortController", CapabilityId::WebCore),
    ("AbortSignal", CapabilityId::WebCore),
    ("addEventListener", CapabilityId::WebCore),
    ("removeEventListener", CapabilityId::WebCore),
    ("dispatchEvent", CapabilityId::WebCore),
    ("fetch", CapabilityId::WebFetch),
    ("Headers", CapabilityId::WebFetch),
    ("Request", CapabilityId::WebFetch),
    ("Response", CapabilityId::WebFetch),
    ("EventSource", CapabilityId::WebFetch),
    ("caches", CapabilityId::WebCache),
    ("Cache", CapabilityId::WebCache),
    ("CacheStorage", CapabilityId::WebCache),
    ("WebSocket", CapabilityId::WebWebSocket),
    ("WebSocketStream", CapabilityId::WebWebSocket),
    ("WebTransport", CapabilityId::WebWebTransport),
    (
        "WebTransportBidirectionalStream",
        CapabilityId::WebWebTransport,
    ),
    (
        "WebTransportDatagramDuplexStream",
        CapabilityId::WebWebTransport,
    ),
    ("WebTransportError", CapabilityId::WebWebTransport),
    ("WebTransportReceiveStream", CapabilityId::WebWebTransport),
    ("WebTransportSendStream", CapabilityId::WebWebTransport),
    ("RTCPeerConnection", CapabilityId::WebWebRtc),
    ("RTCDataChannel", CapabilityId::WebWebRtc),
    ("RTCDataChannelEvent", CapabilityId::WebWebRtc),
    ("RTCError", CapabilityId::WebWebRtc),
    ("RTCErrorEvent", CapabilityId::WebWebRtc),
    ("RTCIceCandidate", CapabilityId::WebWebRtc),
    ("RTCPeerConnectionIceErrorEvent", CapabilityId::WebWebRtc),
    ("RTCPeerConnectionIceEvent", CapabilityId::WebWebRtc),
    ("RTCSessionDescription", CapabilityId::WebWebRtc),
    ("RTCStatsReport", CapabilityId::WebWebRtc),
    ("console", CapabilityId::WebConsole),
    ("performance", CapabilityId::WebPerformance),
    ("PerformanceEntry", CapabilityId::WebPerformance),
    ("PerformanceMark", CapabilityId::WebPerformance),
    ("PerformanceMeasure", CapabilityId::WebPerformance),
    ("PerformanceObserver", CapabilityId::WebPerformance),
    ("PerformanceObserverEntryList", CapabilityId::WebPerformance),
    ("scheduler", CapabilityId::WebScheduling),
    ("TaskController", CapabilityId::WebScheduling),
    ("TaskSignal", CapabilityId::WebScheduling),
    ("TaskPriorityChangeEvent", CapabilityId::WebScheduling),
    ("requestIdleCallback", CapabilityId::WebScheduling),
    ("cancelIdleCallback", CapabilityId::WebScheduling),
    ("requestAnimationFrame", CapabilityId::WebScheduling),
    ("cancelAnimationFrame", CapabilityId::WebScheduling),
    ("setTimeout", CapabilityId::WebTimers),
    ("clearTimeout", CapabilityId::WebTimers),
    ("setInterval", CapabilityId::WebTimers),
    ("clearInterval", CapabilityId::WebTimers),
    ("queueMicrotask", CapabilityId::WebTimers),
    ("ReadableStream", CapabilityId::WebStreams),
    ("ReadableStreamDefaultReader", CapabilityId::WebStreams),
    ("ReadableStreamBYOBReader", CapabilityId::WebStreams),
    ("ReadableStreamDefaultController", CapabilityId::WebStreams),
    ("ReadableByteStreamController", CapabilityId::WebStreams),
    ("ReadableStreamBYOBRequest", CapabilityId::WebStreams),
    ("WritableStream", CapabilityId::WebStreams),
    ("WritableStreamDefaultWriter", CapabilityId::WebStreams),
    ("WritableStreamDefaultController", CapabilityId::WebStreams),
    ("TransformStream", CapabilityId::WebStreams),
    ("TransformStreamDefaultController", CapabilityId::WebStreams),
    ("ByteLengthQueuingStrategy", CapabilityId::WebStreams),
    ("CountQueuingStrategy", CapabilityId::WebStreams),
    ("TextEncoderStream", CapabilityId::WebEncoding),
    ("TextDecoderStream", CapabilityId::WebEncoding),
    ("CompressionStream", CapabilityId::WebCompression),
    ("DecompressionStream", CapabilityId::WebCompression),
    ("Blob", CapabilityId::WebBlob),
    ("File", CapabilityId::WebBlob),
    ("FileReader", CapabilityId::WebBlob),
    ("FormData", CapabilityId::WebBlob),
    ("URL", CapabilityId::WebUrl),
    ("URLSearchParams", CapabilityId::WebUrl),
    ("URLPattern", CapabilityId::WebUrlPattern),
    ("crypto", CapabilityId::WebCrypto),
    ("CryptoKey", CapabilityId::WebCrypto),
    ("CryptoKeyPair", CapabilityId::WebCrypto),
    ("SubtleCrypto", CapabilityId::WebCrypto),
    ("AsyncContext", CapabilityId::JsAsyncContext),
    ("DisposableStack", CapabilityId::JsBuiltins),
    ("AsyncDisposableStack", CapabilityId::JsBuiltins),
    ("SuppressedError", CapabilityId::JsBuiltins),
    ("Float16Array", CapabilityId::JsBuiltins),
    ("Iterator", CapabilityId::JsBuiltins),
    ("Temporal", CapabilityId::JsTemporal),
    ("Intl", CapabilityId::JsIntl),
    ("FileSystemHandle", CapabilityId::WebFilesystem),
    ("FileSystemFileHandle", CapabilityId::WebFilesystem),
    ("FileSystemDirectoryHandle", CapabilityId::WebFilesystem),
    ("FileSystemWritableFileStream", CapabilityId::WebFilesystem),
    ("FileSystemSyncAccessHandle", CapabilityId::WebFilesystem),
    ("FileSystemObserver", CapabilityId::WebFilesystem),
    ("showOpenFilePicker", CapabilityId::WebPickers),
    ("showSaveFilePicker", CapabilityId::WebPickers),
    ("showDirectoryPicker", CapabilityId::WebPickers),
    ("Notification", CapabilityId::WebNavigator),
    ("Storage", CapabilityId::WebStorage),
    ("localStorage", CapabilityId::WebStorage),
    ("sessionStorage", CapabilityId::WebStorage),
    ("structuredClone", CapabilityId::WebChannels),
    ("MessageChannel", CapabilityId::WebChannels),
    ("MessagePort", CapabilityId::WebChannels),
    ("BroadcastChannel", CapabilityId::WebChannels),
];

/// Mapping from static member accesses on standard JS globals (`Uint8Array.fromBase64`,
/// `Math.f16round`, `Math.sumPrecise`, `Object.groupBy`, `Map.groupBy`, `Promise.withResolvers`,
/// `Promise.try`, `RegExp.escape`, `Error.isError`) to a native capability.
const STATIC_BUILTIN_MEMBER_TABLE: &[(&str, &str, CapabilityId)] = &[
    ("Uint8Array", "fromBase64", CapabilityId::JsBuiltins),
    ("Uint8Array", "fromHex", CapabilityId::JsBuiltins),
    ("Math", "f16round", CapabilityId::JsBuiltins),
    ("Math", "sumPrecise", CapabilityId::JsBuiltins),
    ("Object", "groupBy", CapabilityId::JsBuiltins),
    ("Map", "groupBy", CapabilityId::JsBuiltins),
    ("Promise", "withResolvers", CapabilityId::JsBuiltins),
    ("Promise", "try", CapabilityId::JsBuiltins),
    ("RegExp", "escape", CapabilityId::JsBuiltins),
    ("Error", "isError", CapabilityId::JsBuiltins),
];

/// Prototype method names belonging to ES2024–ES2026 built-in shims (`Uint8Array`, `DataView`,
/// `Set` algebra, `Iterator` helpers).
const ES2026_PROTOTYPE_METHODS: &[&str] = &[
    "toBase64",
    "setFromBase64",
    "toHex",
    "setFromHex",
    "getFloat16",
    "setFloat16",
    "union",
    "intersection",
    "difference",
    "symmetricDifference",
    "isSubsetOf",
    "isSupersetOf",
    "isDisjointFrom",
    "toArray",
    "take",
    "drop",
];

/// Mapping from `Symbol.<prop>` member accesses to a native capability.
const SYMBOL_MEMBER_CAPABILITY_TABLE: &[(&str, CapabilityId)] = &[
    ("dispose", CapabilityId::JsBuiltins),
    ("asyncDispose", CapabilityId::JsBuiltins),
];

/// Mapping from `navigator.<prop>` member accesses to a native capability.
///
/// Populated as Phase 3+ Web capability crates (`ttunlov_web_locks`, `ttunlov_web_storage`,
/// `ttunlov_web_navigator`, etc.) are added to the workspace.
const NAVIGATOR_MEMBER_CAPABILITY_TABLE: &[(&str, CapabilityId)] = &[
    ("storage", CapabilityId::WebFilesystem),
    ("locks", CapabilityId::WebLocks),
    ("hardwareConcurrency", CapabilityId::WebNavigator),
    ("onLine", CapabilityId::WebNavigator),
    ("language", CapabilityId::WebNavigator),
    ("languages", CapabilityId::WebNavigator),
    ("clipboard", CapabilityId::WebNavigator),
    ("wakeLock", CapabilityId::WebNavigator),
    ("getBattery", CapabilityId::WebNavigator),
    ("permissions", CapabilityId::WebNavigator),
    ("share", CapabilityId::WebNavigator),
    ("canShare", CapabilityId::WebNavigator),
    ("setAppBadge", CapabilityId::WebNavigator),
    ("clearAppBadge", CapabilityId::WebNavigator),
];

/// Result of two-domain capability liveness analysis on a post-tree-shake bundle.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct CapabilityReport {
    /// Deterministic, deduplicated list of surviving `ttunlov_register_*` C symbols.
    pub module_initializers: Vec<String>,
    /// Surviving scoped `ttunlov:*` / `svelte/*` specifiers reported by Rolldown.
    pub surviving_scoped_modules: Vec<String>,
    /// Set of live native capabilities for `app_config.c` and `__boot` shim injection.
    pub live: BTreeSet<CapabilityId>,
    /// Whether dynamic `globalThis[key]` or first-class `globalThis` triggered fallback.
    pub conservative_fallback: bool,
}

impl CapabilityReport {
    /// Returns `true` if `capability` was marked live by analysis or conservative fallback.
    #[must_use]
    pub fn is_live(&self, capability: CapabilityId) -> bool {
        self.live.contains(&capability)
    }

    /// Returns `true` if every live capability in this report is sync-only.
    #[must_use]
    pub fn is_sync_only_release(&self) -> bool {
        self.live.iter().all(|capability| capability.is_sync_only())
    }
}

/// Analyzes a post-tree-shake JavaScript bundle and Rolldown's surviving scoped module IDs
/// to determine the minimal set of live native capability crates.
#[must_use]
pub fn analyze_capabilities(
    js_bundle: &str,
    surviving_scoped_modules: &[String],
) -> CapabilityReport {
    let mut live: BTreeSet<CapabilityId> = BTreeSet::new();
    let mut scoped_list: BTreeSet<String> = BTreeSet::new();

    // Domain 1: Record surviving scoped `ttunlov:*` / `svelte/*` modules after tree-shaking.
    for specifier in surviving_scoped_modules {
        let normalized = specifier.trim_start_matches('\0');
        scoped_list.insert(normalized.to_owned());
        if let Some(cap) = scoped_module_capability(normalized) {
            live.insert(cap);
        }
    }

    // Domain 2: OXC semantic free-global analysis on the post-tree-shake bundle.
    let mut conservative_fallback = false;
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, js_bundle, SourceType::mjs()).parse();
    if parsed.diagnostics.is_empty() {
        let semantic = SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&parsed.program)
            .semantic;
        analyze_unresolved_globals(&semantic, &mut live, &mut conservative_fallback);
        let mut proto_detector = PrototypeMethodDetector {
            uses_js_builtins: false,
        };
        proto_detector.visit_program(&parsed.program);
        if proto_detector.uses_js_builtins {
            live.insert(CapabilityId::JsBuiltins);
        }
    } else {
        // If parsing ever fails unexpectedly on generated JS, fail safe by retaining all Web/JS crates.
        conservative_fallback = true;
    }

    if conservative_fallback {
        for desc in REGISTERED_CAPABILITIES {
            if matches!(desc.domain, CapabilityDomain::Web | CapabilityDomain::Js) {
                live.insert(desc.id);
            }
        }
    }

    expand_implied_capabilities(&scoped_list, &mut live);

    let mut module_initializers = Vec::new();
    for desc in REGISTERED_CAPABILITIES {
        if live.contains(&desc.id)
            && let Some(symbol) = desc.register_symbol
        {
            module_initializers.push(symbol.to_owned());
        }
    }

    CapabilityReport {
        module_initializers,
        surviving_scoped_modules: scoped_list.into_iter().collect(),
        live,
        conservative_fallback,
    }
}

fn expand_implied_capabilities(scoped_list: &BTreeSet<String>, live: &mut BTreeSet<CapabilityId>) {
    if scoped_list.contains("ttunlov:shared/assets") {
        live.extend([
            CapabilityId::WebUrl,
            CapabilityId::WebBlob,
            CapabilityId::WebCore,
            CapabilityId::JsBuiltins,
        ]);
    }
    loop {
        let mut added_capability = false;
        for descriptor in REGISTERED_CAPABILITIES {
            if !live.contains(&descriptor.id) {
                continue;
            }
            for &implied in descriptor.implies {
                added_capability |= live.insert(implied);
            }
        }
        if !added_capability {
            break;
        }
    }
}

fn analyze_unresolved_globals(
    semantic: &Semantic<'_>,
    live: &mut BTreeSet<CapabilityId>,
    conservative_fallback: &mut bool,
) {
    let scoping = semantic.scoping();
    for (name, ref_ids) in scoping.root_unresolved_references() {
        let ident = name.as_str();
        if ident == "globalThis" {
            for &ref_id in ref_ids {
                inspect_global_this_ref(semantic, ref_id, live, conservative_fallback);
            }
        } else {
            for &ref_id in ref_ids {
                let node_id = scoping.get_reference(ref_id).node_id();
                record_global_reference(semantic, ident, node_id, live);
            }
        }
    }
}

fn inspect_global_this_ref(
    semantic: &Semantic<'_>,
    ref_id: ReferenceId,
    live: &mut BTreeSet<CapabilityId>,
    conservative_fallback: &mut bool,
) {
    let node_id = semantic.scoping().get_reference(ref_id).node_id();
    let ref_span = semantic.nodes().kind(node_id).span();
    let Some((parent_id, parent_kind)) = first_meaningful_parent(semantic, node_id) else {
        *conservative_fallback = true;
        return;
    };

    match parent_kind {
        AstKind::StaticMemberExpression(member)
            if span_contains(member.object.span(), ref_span) =>
        {
            record_global_this_property(
                semantic,
                parent_id,
                member.property.name.as_str(),
                live,
                conservative_fallback,
            );
        }
        AstKind::ComputedMemberExpression(member)
            if span_contains(member.object.span(), ref_span) =>
        {
            if let Some(static_key) = extract_static_string_key(&member.expression) {
                record_global_this_property(
                    semantic,
                    parent_id,
                    static_key,
                    live,
                    conservative_fallback,
                );
            } else {
                *conservative_fallback = true;
            }
        }
        AstKind::UnaryExpression(unary) if unary.operator == UnaryOperator::Typeof => {
            // `typeof globalThis` does not expose or index the global object.
        }
        _ => {
            // `globalThis` passed as a first-class value (assignment, call argument, return, etc.).
            *conservative_fallback = true;
        }
    }
}

fn record_global_this_property(
    semantic: &Semantic<'_>,
    member_node_id: NodeId,
    prop: &str,
    live: &mut BTreeSet<CapabilityId>,
    conservative_fallback: &mut bool,
) {
    if prop == "globalThis" {
        // Accessing `globalThis.globalThis` aliases the global object; treat conservatively.
        *conservative_fallback = true;
    } else {
        record_global_reference(semantic, prop, member_node_id, live);
    }
}

fn record_global_reference(
    semantic: &Semantic<'_>,
    ident: &str,
    node_id: NodeId,
    live: &mut BTreeSet<CapabilityId>,
) {
    match ident {
        "Symbol" => {
            if let Some(nested) = static_member_property_of_node(semantic, node_id)
                && let Some(cap) = lookup_table(SYMBOL_MEMBER_CAPABILITY_TABLE, &nested)
            {
                live.insert(cap);
            }
        }
        "AbortSignal" => {
            live.insert(CapabilityId::WebCore);
            if static_member_property_of_node(semantic, node_id).as_deref() == Some("timeout") {
                live.insert(CapabilityId::WebTimers);
            }
        }
        "navigator" => {
            if let Some(nested) = static_member_property_of_node(semantic, node_id) {
                if let Some(cap) = lookup_table(NAVIGATOR_MEMBER_CAPABILITY_TABLE, &nested) {
                    live.insert(cap);
                }
            } else {
                live.insert(CapabilityId::WebNavigator);
            }
        }
        other => {
            if let Some(cap) = lookup_table(GLOBAL_CAPABILITY_TABLE, other) {
                live.insert(cap);
            }
            if let Some(nested) = static_member_property_of_node(semantic, node_id)
                && let Some(cap) = lookup_static_builtin_member(other, &nested)
            {
                live.insert(cap);
            }
        }
    }
}

fn static_member_property_of_node(semantic: &Semantic<'_>, node_id: NodeId) -> Option<String> {
    let target_span = semantic.nodes().kind(node_id).span();
    let (_, parent_kind) = first_meaningful_parent(semantic, node_id)?;
    match parent_kind {
        AstKind::StaticMemberExpression(member)
            if span_contains(member.object.span(), target_span) =>
        {
            Some(member.property.name.as_str().to_owned())
        }
        AstKind::ComputedMemberExpression(member)
            if span_contains(member.object.span(), target_span) =>
        {
            extract_static_string_key(&member.expression).map(ToOwned::to_owned)
        }
        _ => None,
    }
}

fn first_meaningful_parent<'a>(
    semantic: &Semantic<'a>,
    node_id: NodeId,
) -> Option<(NodeId, AstKind<'a>)> {
    for parent_id in semantic.nodes().ancestor_ids(node_id) {
        let kind = semantic.nodes().kind(parent_id);
        match kind {
            AstKind::ParenthesizedExpression(_) | AstKind::ChainExpression(_) => {}
            other => return Some((parent_id, other)),
        }
    }
    None
}

fn extract_static_string_key<'a>(expr: &'a Expression<'a>) -> Option<&'a str> {
    match expr {
        Expression::StringLiteral(lit) => lit.value.as_str(),
        Expression::TemplateLiteral(tpl) if tpl.expressions.is_empty() && tpl.quasis.len() == 1 => {
            #[expect(
                clippy::redundant_closure_for_method_calls,
                reason = "oxc_str::js_str::JSStr is a transitive type from oxc_ast"
            )]
            let cooked = tpl.quasis[0]
                .value
                .cooked
                .and_then(|cooked| cooked.as_str());
            cooked
        }
        Expression::ParenthesizedExpression(paren) => extract_static_string_key(&paren.expression),
        _ => None,
    }
}

fn span_contains(outer: Span, inner: Span) -> bool {
    outer.start <= inner.start && inner.end <= outer.end
}

fn lookup_table(table: &[(&str, CapabilityId)], key: &str) -> Option<CapabilityId> {
    table
        .iter()
        .find_map(|&(entry, cap)| (entry == key).then_some(cap))
}

fn lookup_static_builtin_member(object: &str, prop: &str) -> Option<CapabilityId> {
    STATIC_BUILTIN_MEMBER_TABLE
        .iter()
        .find_map(|&(obj, key, cap)| (obj == object && key == prop).then_some(cap))
}

struct PrototypeMethodDetector {
    uses_js_builtins: bool,
}

impl<'a> Visit<'a> for PrototypeMethodDetector {
    fn visit_static_member_expression(&mut self, expr: &StaticMemberExpression<'a>) {
        if ES2026_PROTOTYPE_METHODS.contains(&expr.property.name.as_str()) {
            self.uses_js_builtins = true;
        }
        walk::walk_static_member_expression(self, expr);
    }

    fn visit_computed_member_expression(&mut self, expr: &ComputedMemberExpression<'a>) {
        if let Some(key) = extract_static_string_key(&expr.expression)
            && ES2026_PROTOTYPE_METHODS.contains(&key)
        {
            self.uses_js_builtins = true;
        }
        walk::walk_computed_member_expression(self, expr);
    }
}

#[cfg(test)]
#[path = "capabilities_tests.rs"]
mod tests;
