//! Pure-Rust TLS 1.2 and TLS 1.3 configuration foundation for `ttunlov` networking crates.
//!
//! This crate centralizes `rustls` crypto provider installation, PEM certificate chain and
//! private key parsing (PKCS#8, PKCS#1 RSA, and SEC1 EC), OS native root CA verification
//! via `rustls-platform-verifier`, custom `caCertsPEM` trust additions, `serverName` SNI
//! overrides, and ALPN protocol negotiation. It uses `rustls`'s `ring` crypto provider so builds
//! require no `CMake` or OpenSSL/BoringSSL SDKs (avoiding `aws-lc-rs`'s `CMake` dependency).

use std::env;
use std::error::Error;
use std::fmt;
use std::fs;
use std::io::Cursor;
use std::net::SocketAddr;
use std::sync::{Arc, OnceLock};

use rustls::client::WebPkiServerVerifier;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::CryptoProvider;
use rustls::pki_types::pem::{Error as PemError, PemObject};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, ServerName, UnixTime};
use rustls::{
    ClientConfig, DigitallySignedStruct, Error as RustlsError, RootCertStore, ServerConfig,
    SignatureScheme,
};
use rustls_platform_verifier::Verifier as PlatformCertificateVerifier;
use serde::Deserialize;

/// Typed error returned for malformed PEM credentials, invalid SNI names, or TLS failures.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum TlsError {
    /// Failed to parse one or more PEM-encoded X.509 certificates.
    InvalidCertificatePem {
        /// Diagnostic detail describing the parse error.
        detail: String,
    },
    /// Failed to parse a PEM-encoded private key (PKCS#8, PKCS#1 RSA, or SEC1 EC).
    InvalidPrivateKeyPem {
        /// Diagnostic detail describing the parse error.
        detail: String,
    },
    /// No certificate block was found inside the supplied PEM document.
    MissingCertificate,
    /// No private key block was found inside the supplied PEM document.
    MissingPrivateKey,
    /// Supplied SNI `serverName` could not be parsed as a DNS name or IP address.
    InvalidServerName {
        /// Offending server name string.
        server_name: String,
        /// Diagnostic detail describing why parsing failed.
        detail: String,
    },
    /// Failed to construct the `rustls` client or server configuration.
    ConfigurationBuildFailed {
        /// Diagnostic detail from `rustls` or `rustls-platform-verifier`.
        detail: String,
    },
    /// Failed during a TLS handshake.
    HandshakeFailed {
        /// Diagnostic detail from the TLS peer or verifier.
        detail: String,
    },
}

impl TlsError {
    /// Returns the JavaScript error class name corresponding to this error.
    #[must_use]
    pub const fn error_name(&self) -> &'static str {
        "TLSError"
    }
}

impl fmt::Display for TlsError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidCertificatePem { detail } => {
                write!(formatter, "Invalid certificate PEM: {detail}")
            }
            Self::InvalidPrivateKeyPem { detail } => {
                write!(formatter, "Invalid private key PEM: {detail}")
            }
            Self::MissingCertificate => {
                formatter.write_str("Expected at least one PEM-encoded X.509 certificate")
            }
            Self::MissingPrivateKey => {
                formatter.write_str("Expected a PEM-encoded private key (PKCS#8, PKCS#1, or SEC1)")
            }
            Self::InvalidServerName {
                server_name,
                detail,
            } => {
                write!(
                    formatter,
                    "Invalid TLS serverName '{server_name}': {detail}"
                )
            }
            Self::ConfigurationBuildFailed { detail } => {
                write!(formatter, "Failed to build TLS configuration: {detail}")
            }
            Self::HandshakeFailed { detail } => {
                write!(formatter, "TLS handshake failed: {detail}")
            }
        }
    }
}

impl Error for TlsError {}

/// Client-side TLS configuration mirroring `TLSClientOptions` in `ttunlov:net/tls`.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TlsClientConfiguration {
    /// Ordered list of ALPN protocol identifiers advertised in `ClientHello`.
    pub alpn_protocols: Option<Vec<String>>,
    /// Additional PEM-encoded root CA certificates trusted alongside the OS root store.
    #[serde(alias = "caCertsPEM")]
    pub ca_certs_pem: Option<Vec<String>>,
    /// Optional SNI hostname or IP override used for handshake and certificate verification.
    pub server_name: Option<String>,
}

/// Server-side TLS identity configuration mirroring `TLSServerOptions` in `ttunlov:net/tls`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TlsServerConfiguration {
    /// Ordered list of ALPN protocol identifiers advertised during `ServerHello`.
    pub alpn_protocols: Option<Vec<String>>,
    /// PEM-encoded leaf certificate and optional intermediate certificate chain.
    #[serde(alias = "certPEM")]
    pub cert_pem: String,
    /// PEM-encoded private key (PKCS#8, PKCS#1 RSA, or SEC1 EC).
    #[serde(alias = "keyPEM")]
    pub key_pem: String,
}

static INSTALLED_CRYPTO_PROVIDER: OnceLock<Arc<CryptoProvider>> = OnceLock::new();

/// Ensures `rustls`'s `ring` [`CryptoProvider`] is installed once process-wide
/// and returns a shared handle to it.
#[must_use]
pub fn install_crypto_provider() -> Arc<CryptoProvider> {
    Arc::clone(INSTALLED_CRYPTO_PROVIDER.get_or_init(|| {
        // `aws-lc-rs` requires `cmake`, which is unavailable in the lean host build environment.
        #[expect(
            deprecated,
            reason = "aws-lc-rs requires cmake; ring provider is intentionally used"
        )]
        let provider = rustls::crypto::ring::default_provider();
        let _ = provider.clone().install_default();
        Arc::new(provider)
    }))
}

/// Parses a target hostname or IP literal into an owned `rustls` [`ServerName`].
///
/// # Errors
///
/// Returns [`TlsError::InvalidServerName`] if `server_name` is empty or not a valid DNS name or
/// IP address literal.
pub fn parse_server_name(server_name: &str) -> Result<ServerName<'static>, TlsError> {
    ServerName::try_from(server_name.to_owned()).map_err(|error| TlsError::InvalidServerName {
        server_name: server_name.to_owned(),
        detail: error.to_string(),
    })
}

/// Parses one or more X.509 certificates from a PEM document.
///
/// # Errors
///
/// Returns [`TlsError::InvalidCertificatePem`] on malformed PEM syntax or
/// [`TlsError::MissingCertificate`] when no certificate blocks are present.
pub fn parse_certificate_chain_pem(
    certificate_pem: &str,
) -> Result<Vec<CertificateDer<'static>>, TlsError> {
    let mut cursor = Cursor::new(certificate_pem.as_bytes());
    let mut certificates = Vec::new();
    for parse_result in CertificateDer::pem_reader_iter(&mut cursor) {
        let certificate = parse_result.map_err(|error| TlsError::InvalidCertificatePem {
            detail: error.to_string(),
        })?;
        certificates.push(certificate);
    }
    if certificates.is_empty() {
        return Err(TlsError::MissingCertificate);
    }
    Ok(certificates)
}

/// Parses a single private key (PKCS#8, PKCS#1 RSA, or SEC1 EC) from a PEM document.
///
/// # Errors
///
/// Returns [`TlsError::InvalidPrivateKeyPem`] on malformed PEM syntax or
/// [`TlsError::MissingPrivateKey`] when no supported private key block is found.
pub fn parse_private_key_pem(private_key_pem: &str) -> Result<PrivateKeyDer<'static>, TlsError> {
    let mut cursor = Cursor::new(private_key_pem.as_bytes());
    match PrivateKeyDer::from_pem_reader(&mut cursor) {
        Ok(key) => Ok(key),
        Err(PemError::NoItemsFound) => Err(TlsError::MissingPrivateKey),
        Err(error) => Err(TlsError::InvalidPrivateKeyPem {
            detail: error.to_string(),
        }),
    }
}

/// Parses additional trusted root CA certificates from a slice of PEM documents.
///
/// # Errors
///
/// Returns [`TlsError::InvalidCertificatePem`] or [`TlsError::MissingCertificate`] if any PEM
/// entry cannot be decoded into at least one X.509 certificate.
pub fn parse_root_certificates_pem(
    pem_documents: &[String],
) -> Result<Vec<CertificateDer<'static>>, TlsError> {
    let mut roots = Vec::new();
    for document in pem_documents {
        let parsed = parse_certificate_chain_pem(document)?;
        roots.extend(parsed);
    }
    Ok(roots)
}

const EXTRA_CA_CERT_ENV_VAR: &str = "TTUNLOV_TEST_EXTRA_CA_CERTIFICATE_PATH";

/// Loads an optional extra PEM root CA certificate from `TTUNLOV_TEST_EXTRA_CA_CERTIFICATE_PATH`.
///
/// Returns an empty `Vec` when dev features are disabled, or when the environment variable is
/// unset, blank, or unreadable.
#[must_use]
pub fn load_extra_ca_certs() -> Vec<String> {
    if !(cfg!(test) || ttunlov_host_runtime::are_dev_features_enabled()) {
        return Vec::new();
    }
    let Ok(path) = env::var(EXTRA_CA_CERT_ENV_VAR) else {
        return Vec::new();
    };
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    fs::read_to_string(trimmed).map_or_else(|_| Vec::new(), |pem_text| vec![pem_text])
}

/// Resolves a `(host, port)` pair to its first [`SocketAddr`] using Tokio DNS resolution.
///
/// # Errors
///
/// Returns a diagnostic string when DNS lookup fails or yields no addresses.
pub async fn resolve_socket_address(host: &str, port: u16) -> Result<SocketAddr, String> {
    let lookup_target = if host.contains(':') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    };
    tokio::net::lookup_host(lookup_target)
        .await
        .map_err(|error| format!("DNS resolution failed for '{host}:{port}': {error}"))?
        .next()
        .ok_or_else(|| format!("DNS resolution returned no addresses for '{host}:{port}'"))
}

fn build_server_config_inner(
    configuration: &TlsServerConfiguration,
    quic_only: bool,
) -> Result<Arc<ServerConfig>, TlsError> {
    let crypto_provider = install_crypto_provider();
    let certificate_chain = parse_certificate_chain_pem(&configuration.cert_pem)?;
    let private_key = parse_private_key_pem(&configuration.key_pem)?;

    let builder = ServerConfig::builder_with_provider(crypto_provider);
    let versioned_builder = if quic_only {
        builder.with_protocol_versions(&[&rustls::version::TLS13])
    } else {
        builder.with_safe_default_protocol_versions()
    };

    let mut server_config = versioned_builder
        .map_err(|error| TlsError::ConfigurationBuildFailed {
            detail: error.to_string(),
        })?
        .with_no_client_auth()
        .with_single_cert(certificate_chain, private_key)
        .map_err(|error| TlsError::ConfigurationBuildFailed {
            detail: error.to_string(),
        })?;

    if let Some(protocols) = &configuration.alpn_protocols {
        server_config.alpn_protocols = protocols
            .iter()
            .map(|protocol| protocol.as_bytes().to_vec())
            .collect();
    }

    Ok(Arc::new(server_config))
}

fn build_client_config_inner(
    configuration: &TlsClientConfiguration,
    quic_only: bool,
) -> Result<Arc<ClientConfig>, TlsError> {
    let crypto_provider = install_crypto_provider();
    let extra_roots = match &configuration.ca_certs_pem {
        Some(pem_documents) if !pem_documents.is_empty() => {
            parse_root_certificates_pem(pem_documents)?
        }
        _ => Vec::new(),
    };

    let verifier = build_server_cert_verifier(&crypto_provider, extra_roots)?;
    let builder = ClientConfig::builder_with_provider(crypto_provider);
    let versioned_builder = if quic_only {
        builder.with_protocol_versions(&[&rustls::version::TLS13])
    } else {
        builder.with_safe_default_protocol_versions()
    };

    let mut client_config = versioned_builder
        .map_err(|error| TlsError::ConfigurationBuildFailed {
            detail: error.to_string(),
        })?
        .dangerous()
        .with_custom_certificate_verifier(verifier)
        .with_no_client_auth();

    if let Some(protocols) = &configuration.alpn_protocols {
        client_config.alpn_protocols = protocols
            .iter()
            .map(|protocol| protocol.as_bytes().to_vec())
            .collect();
    }

    Ok(Arc::new(client_config))
}

/// Builds a `rustls` [`ServerConfig`] supporting TLS 1.2 and TLS 1.3 using pure-Rust crypto.
///
/// # Errors
///
/// Returns [`TlsError`] if the certificate chain or private key PEM is invalid or rejected by
/// `rustls`.
pub fn build_server_config(
    configuration: &TlsServerConfiguration,
) -> Result<Arc<ServerConfig>, TlsError> {
    build_server_config_inner(configuration, false)
}

/// Builds a `rustls` [`ClientConfig`] supporting TLS 1.2 and TLS 1.3 using pure-Rust crypto,
/// OS native root CA verification via `rustls-platform-verifier`, and optional additive
/// `caCertsPEM` trust anchors.
///
/// # Errors
///
/// Returns [`TlsError`] if any supplied `caCertsPEM` entry is malformed or the verifier cannot
/// be constructed.
pub fn build_client_config(
    configuration: &TlsClientConfiguration,
) -> Result<Arc<ClientConfig>, TlsError> {
    build_client_config_inner(configuration, false)
}

/// Builds a `rustls` [`ClientConfig`] configured for QUIC v1 (TLS 1.3 only).
///
/// # Errors
///
/// Returns [`TlsError`] if `caCertsPEM` is invalid or the TLS 1.3 client configuration fails.
pub fn build_quic_client_config(
    configuration: &TlsClientConfiguration,
) -> Result<Arc<ClientConfig>, TlsError> {
    build_client_config_inner(configuration, true)
}

/// Builds a `rustls` [`ServerConfig`] configured for QUIC v1 (TLS 1.3 only).
///
/// # Errors
///
/// Returns [`TlsError`] if PEM credentials are invalid or TLS 1.3 server construction fails.
pub fn build_quic_server_config(
    configuration: &TlsServerConfiguration,
) -> Result<Arc<ServerConfig>, TlsError> {
    build_server_config_inner(configuration, true)
}

fn build_server_cert_verifier(
    crypto_provider: &Arc<CryptoProvider>,
    extra_roots: Vec<CertificateDer<'static>>,
) -> Result<Arc<dyn ServerCertVerifier>, TlsError> {
    let platform_verifier = Arc::new(PlatformCertificateVerifier::new());

    if extra_roots.is_empty() {
        return Ok(platform_verifier);
    }

    let mut custom_root_store = RootCertStore::empty();
    for root in extra_roots {
        custom_root_store
            .add(root)
            .map_err(|error| TlsError::InvalidCertificatePem {
                detail: error.to_string(),
            })?;
    }
    let custom_verifier = WebPkiServerVerifier::builder_with_provider(
        Arc::new(custom_root_store),
        Arc::clone(crypto_provider),
    )
    .build()
    .map_err(|error| TlsError::ConfigurationBuildFailed {
        detail: error.to_string(),
    })?;

    Ok(Arc::new(CombinedRootVerifier {
        custom_verifier,
        platform_verifier,
    }))
}

#[derive(Debug)]
struct CombinedRootVerifier {
    custom_verifier: Arc<WebPkiServerVerifier>,
    platform_verifier: Arc<PlatformCertificateVerifier>,
}

impl ServerCertVerifier for CombinedRootVerifier {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        ocsp_response: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, RustlsError> {
        match self.custom_verifier.verify_server_cert(
            end_entity,
            intermediates,
            server_name,
            ocsp_response,
            now,
        ) {
            Ok(verified) => Ok(verified),
            Err(custom_error) => self
                .platform_verifier
                .verify_server_cert(end_entity, intermediates, server_name, ocsp_response, now)
                .map_err(|_| custom_error),
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, RustlsError> {
        self.custom_verifier
            .verify_tls12_signature(message, cert, dss)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, RustlsError> {
        self.custom_verifier
            .verify_tls13_signature(message, cert, dss)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.custom_verifier.supported_verify_schemes()
    }
}

#[cfg(test)]
mod tests;
