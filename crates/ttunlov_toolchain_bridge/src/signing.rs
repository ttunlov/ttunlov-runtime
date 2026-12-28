//! Pure-Rust code signing dispatch for `ttunlov:toolchain/signing`.

use crate::{coded_error_envelope, unknown_operation};

pub(crate) fn dispatch_signing_rpc(operation: &str, _payload_json: &str) -> String {
    match operation {
        "sign_apple" => coded_error_envelope(
            "SigningError",
            "NotImplemented",
            "Apple code signing backend is not yet enabled",
        ),
        "sign_android" => coded_error_envelope(
            "SigningError",
            "NotImplemented",
            "Android APK v2/v3 signing backend is not yet enabled",
        ),
        other => unknown_operation("toolchain_signing", other),
    }
}
