/**
 * Shared test CA and leaf TLS certificate fixture plus binary path helper for
 * `stdlib/net/*.test.ts`.
 *
 * Uses the `.spec.ts` suffix so both `ttunlov test` and `ttunlov api-reference` skip it.
 */
import { createTemporaryDirectory, readText, writeText } from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { get as getEnvironment } from "ttunlov:platform/environment";
import { join } from "ttunlov:platform/path";
import { getWorkingDirectory } from "ttunlov:runtime/process";

/**
 * Self-signed test certificate authority and signed leaf certificate generated once per test
 * process so rustls/webpki accepts the leaf as an end-entity certificate.
 */
export interface TLSCertificateFixture {
  readonly authorityPath: string;
  readonly authorityPEM: string;
  readonly certificatePath: string;
  readonly certificatePEM: string;
  readonly directoryPath: string;
  readonly privateKeyPath: string;
  readonly privateKeyPEM: string;
}

let cachedCertificatePromise: Promise<TLSCertificateFixture> | undefined;

/**
 * Resolves the `ttunlov` CLI binary path for child-process tests that require
 * process-level environment overrides such as `TTUNLOV_EXTRA_CA_CERT_PEM_PATH`.
 */
export function getTtunlovBinaryPath(): string {
  return getEnvironment("TTUNLOV_BIN") ?? join(getWorkingDirectory(), "target/stage2/ttunlov");
}

async function runOpenSSL(argumentsList: readonly string[], label: string): Promise<void> {
  const output = await exec("openssl", { arguments: argumentsList });
  if (!output.success) {
    throw new Error(`Failed to ${label}: ${output.stderrText()}`);
  }
}

async function generateSelfSignedCertificate(): Promise<TLSCertificateFixture> {
  const temporaryDirectory = await createTemporaryDirectory({
    prefix: "ttunlov-net-tls-",
  });
  const authorityKeyPath = join(temporaryDirectory.path, "ca-key.pem");
  const authorityPath = join(temporaryDirectory.path, "ca-cert.pem");
  const privateKeyPath = join(temporaryDirectory.path, "server-key.pem");
  const requestPath = join(temporaryDirectory.path, "server.csr");
  const certificatePath = join(temporaryDirectory.path, "server-cert.pem");
  const extensionConfigPath = join(temporaryDirectory.path, "server-ext.cnf");

  await writeText(
    extensionConfigPath,
    [
      "basicConstraints=critical,CA:FALSE",
      "keyUsage=critical,digitalSignature",
      "extendedKeyUsage=serverAuth",
      "subjectAltName=DNS:localhost,IP:127.0.0.1",
      "",
    ].join("\n"),
  );

  await runOpenSSL(
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-keyout",
      authorityKeyPath,
      "-out",
      authorityPath,
      "-days",
      "7",
      "-noenc",
      "-subj",
      "/CN=ttunlov-test-ca",
      "-addext",
      "basicConstraints=critical,CA:TRUE",
      "-addext",
      "keyUsage=critical,keyCertSign,cRLSign",
    ],
    "generate test CA certificate",
  );

  await runOpenSSL(
    [
      "req",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-keyout",
      privateKeyPath,
      "-out",
      requestPath,
      "-noenc",
      "-subj",
      "/CN=localhost",
    ],
    "generate server CSR",
  );

  await runOpenSSL(
    [
      "x509",
      "-req",
      "-in",
      requestPath,
      "-CA",
      authorityPath,
      "-CAkey",
      authorityKeyPath,
      "-CAcreateserial",
      "-out",
      certificatePath,
      "-days",
      "7",
      "-extfile",
      extensionConfigPath,
    ],
    "sign server leaf certificate",
  );

  const [authorityPEM, certificatePEM, privateKeyPEM] = await Promise.all([
    readText(authorityPath),
    readText(certificatePath),
    readText(privateKeyPath),
  ]);

  return {
    authorityPEM,
    authorityPath,
    certificatePEM,
    privateKeyPEM,
    certificatePath,
    privateKeyPath,
    directoryPath: temporaryDirectory.path,
  };
}

/**
 * Generates and caches a local ECDSA P-256 CA and signed leaf certificate valid for
 * `localhost` and `127.0.0.1`.
 */
export function getSelfSignedCertificate(): Promise<TLSCertificateFixture> {
  if (cachedCertificatePromise === undefined) {
    cachedCertificatePromise = generateSelfSignedCertificate();
  }
  return cachedCertificatePromise;
}
