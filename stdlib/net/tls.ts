/**
 * Provides shared TLS 1.2 and 1.3 configuration options and `TLSError` for networking modules.
 *
 * @module ttunlov:net/tls
 */

/**
 * Thrown or rejected when parsing `certPEM`/`keyPEM`/`caCertsPEM` fails, or on
 * handshake, certificate verification, or ALPN errors.
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause from `options.cause`.
 * - `message`: Diagnostic message.
 * - `name`: Always `"TLSError"`.
 *
 * @example
 * ```ts
 * import { TLSError } from "ttunlov:net/tls";
 *
 * function assertPEMCertificate(pem: string): void {
 *   if (!pem.includes("BEGIN CERTIFICATE")) {
 *     throw new TLSError("Expected a PEM-encoded X.509 certificate");
 *   }
 * }
 *
 * try {
 *   assertPEMCertificate("not-a-certificate");
 * } catch (error: unknown) {
 *   if (error instanceof TLSError) {
 *     console.error(`${error.name}: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class TLSError extends Error {
  /**
   * Creates a new `TLSError`.
   *
   * @param message TLS failure message. Defaults to `""`.
   * @param options Standard `ErrorOptions` (`{ cause }`).
   */
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "TLSError";
  }
}

/**
 * Client TLS options for `connect()` in `ttunlov:net/tcp` and
 * `ttunlov:net/quic`.
 *
 * @example
 * ```ts
 * import type { TLSClientOptions } from "ttunlov:net/tls";
 * import { readText } from "ttunlov:io/filesystem";
 * import { APPLICATION_DIRECTORIES, join } from "ttunlov:platform/path";
 *
 * const caCertPEM = await readText(join(APPLICATION_DIRECTORIES.config, "ca-cert.pem"));
 *
 * const clientTLS: TLSClientOptions = {
 *   serverName: "localhost",
 *   caCertsPEM: [caCertPEM],
 *   alpnProtocols: ["rpc/1"],
 * };
 *
 * console.log(`Configured SNI: ${clientTLS.serverName ?? "default"}`);
 * ```
 */
export interface TLSClientOptions {
  /** Ordered ALPN protocol IDs advertised in `ClientHello`. */
  readonly alpnProtocols?: readonly string[];
  /** Extra PEM root CA certs trusted alongside the OS store. */
  readonly caCertsPEM?: readonly string[];
  /**
   * SNI hostname override for handshake and verification. Uses `connect()` `hostname` when omitted.
   *
   * @default `undefined`
   */
  readonly serverName?: string;
}

/**
 * Server TLS identity and ALPN options for `serve()` in `ttunlov:net/http`,
 * `ttunlov:net/tcp`, and `ttunlov:net/quic`.
 *
 * @example
 * ```ts
 * import type { TLSServerOptions } from "ttunlov:net/tls";
 * import { readText } from "ttunlov:io/filesystem";
 * import { TLSError } from "ttunlov:net/tls";
 * import { APPLICATION_DIRECTORIES, join } from "ttunlov:platform/path";
 *
 * const [certPEM, keyPEM] = await Promise.all([
 *   readText(join(APPLICATION_DIRECTORIES.config, "dev-cert.pem")),
 *   readText(join(APPLICATION_DIRECTORIES.config, "dev-key.pem")),
 * ]);
 * if (!certPEM.includes("BEGIN CERTIFICATE")) {
 *   throw new TLSError("Certificate file dev-cert.pem does not contain a PEM certificate");
 * }
 *
 * const serverTLS: TLSServerOptions = {
 *   certPEM: certPEM,
 *   keyPEM: keyPEM,
 *   alpnProtocols: ["h2", "http/1.1"],
 * };
 *
 * console.log(`Server ALPN count: ${serverTLS.alpnProtocols?.length ?? 0}`);
 * ```
 */
export interface TLSServerOptions {
  /** Ordered ALPN protocol IDs advertised in `ServerHello`. */
  readonly alpnProtocols?: readonly string[];
  /** PEM leaf cert and optional intermediate chain. */
  readonly certPEM: string;
  /** PEM private key (PKCS#8, PKCS#1 RSA, or SEC1 EC). */
  readonly keyPEM: string;
}
