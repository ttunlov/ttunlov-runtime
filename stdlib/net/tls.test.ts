/**
 * Loopback tests for TLS-over-TCP using `ttunlov:net/tls` options with `ttunlov:net/tcp`.
 */
import type { TCPConnection } from "ttunlov:net/tcp";
import { readStreamText } from "ttunlov:bytes/buffer";
import { connect, serve } from "ttunlov:net/tcp";
import { TLSError } from "ttunlov:net/tls";
import { assertRejects } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import { getSelfSignedCertificate } from "./tls-helpers.spec.ts";

const utf8Encoder = new TextEncoder();

describe("ttunlov:net/tls", () => {
  test("constructs TLSError with expected name, message, and cause", () => {
    const rootCause = new Error("bad pem");
    const tlsError = new TLSError("certificate parse failed", { cause: rootCause });
    expect(tlsError).toBeInstanceOf(Error);
    expect(tlsError).toBeInstanceOf(TLSError);
    expect(tlsError.name).toBe("TLSError");
    expect(tlsError.message).toBe("certificate parse failed");
    expect(tlsError.cause).toBe(rootCause);
  });

  test("negotiates TLS with custom CA, ALPN, and half-close echo", async () => {
    const fixture = await getSelfSignedCertificate();
    const serverAlpnPromise = Promise.withResolvers<string | undefined>();

    await using server = await serve({
      hostname: "127.0.0.1",
      tls: {
        certPEM: fixture.certificatePEM,
        keyPEM: fixture.privateKeyPEM,
        alpnProtocols: ["echo/1", "http/1.1"],
      },
      async onConnection(connection: TCPConnection): Promise<void> {
        await using activeConnection = connection;
        serverAlpnPromise.resolve(activeConnection.alpnProtocol);
        const incoming = await readStreamText(activeConnection.readable);
        const writer = activeConnection.writable.getWriter();
        await writer.write(utf8Encoder.encode(`tls-echo:${incoming}`));
        await writer.close();
      },
    });

    await using client = await connect({
      hostname: server.hostname,
      port: server.port,
      tls: {
        serverName: "localhost",
        caCertsPEM: [fixture.authorityPEM],
        alpnProtocols: ["echo/1"],
      },
    });

    expect(client.alpnProtocol).toBe("echo/1");
    expect(await serverAlpnPromise.promise).toBe("echo/1");

    const writer = client.writable.getWriter();
    await writer.write(utf8Encoder.encode("secure-payload"));
    await writer.close();

    expect(await readStreamText(client.readable)).toBe("tls-echo:secure-payload");
  });

  test("rejects untrusted self-signed certificate when custom CA is omitted", async () => {
    const fixture = await getSelfSignedCertificate();

    await using server = await serve({
      hostname: "127.0.0.1",
      tls: {
        certPEM: fixture.certificatePEM,
        keyPEM: fixture.privateKeyPEM,
      },
      onConnection(): void {},
    });

    await assertRejects(
      () =>
        connect({
          hostname: server.hostname,
          port: server.port,
          tls: {
            serverName: "localhost",
          },
        }),
      TLSError,
    );
  });

  test("rejects invalid server PEM credentials with TLSError", async () => {
    await assertRejects(
      () =>
        serve({
          hostname: "127.0.0.1",
          tls: {
            certPEM: "not-a-valid-certificate",
            keyPEM: "not-a-valid-key",
          },
          onConnection(): void {},
        }),
      TLSError,
    );
  });
});
