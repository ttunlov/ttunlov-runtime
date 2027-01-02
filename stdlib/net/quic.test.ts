/**
 * Loopback tests for `ttunlov:net/quic` covering QUIC v1 listen/connect, ALPN negotiation,
 * bidirectional streams, unidirectional streams, unreliable datagrams, and error handling.
 */
import type { QUICConnection } from "ttunlov:net/quic";
import { readStreamText } from "ttunlov:bytes/buffer";
import { connect, QUICBindError, QUICStreamError, serve } from "ttunlov:net/quic";
import { TLSError } from "ttunlov:net/tls";
import { assertRejects } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import { getSelfSignedCertificate } from "./tls-helpers.spec.ts";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

describe("ttunlov:net/quic", () => {
  test("negotiates ALPN and echoes bidirectional streams, unidirectional streams, and datagrams", async () => {
    const fixture = await getSelfSignedCertificate();
    const serverAlpnPromise = Promise.withResolvers<string | undefined>();
    const serverUniPromise = Promise.withResolvers<string>();

    await using server = await serve({
      hostname: "127.0.0.1",
      tls: {
        certPEM: fixture.certificatePEM,
        keyPEM: fixture.privateKeyPEM,
        alpnProtocols: ["echo/1", "alt/1"],
      },
      async onConnection(connection: QUICConnection): Promise<void> {
        await using activeConnection = connection;
        serverAlpnPromise.resolve(activeConnection.alpnProtocol);

        const handleBiStream = async (): Promise<void> => {
          const biReader = activeConnection.incomingBidirectionalStreams.getReader();
          try {
            const nextStream = await biReader.read();
            if (!nextStream.done) {
              const incomingText = await readStreamText(nextStream.value.readable);
              const writer = nextStream.value.writable.getWriter();
              await writer.write(utf8Encoder.encode(`bi-echo:${incomingText}`));
              await writer.close();
            }
          } finally {
            biReader.releaseLock();
          }
        };

        const handleUniStream = async (): Promise<void> => {
          const uniReader = activeConnection.incomingUnidirectionalStreams.getReader();
          try {
            const nextStream = await uniReader.read();
            if (!nextStream.done) {
              serverUniPromise.resolve(await readStreamText(nextStream.value));
            }
          } finally {
            uniReader.releaseLock();
          }
        };

        const handleDatagram = async (): Promise<void> => {
          const datagramReader = activeConnection.incomingDatagrams.getReader();
          try {
            const firstDatagram = await datagramReader.read();
            if (!firstDatagram.done) {
              const payload = utf8Decoder.decode(firstDatagram.value);
              await activeConnection.sendDatagram(utf8Encoder.encode(`dg-echo:${payload}`));
            }
          } finally {
            datagramReader.releaseLock();
          }
        };

        await Promise.all([handleBiStream(), handleUniStream(), handleDatagram()]);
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
    expect(client.remotePort).toBe(server.port);

    const biStream = await client.createBidirectionalStream();
    const biWriter = biStream.writable.getWriter();
    await biWriter.write(utf8Encoder.encode("hello-bi"));
    await biWriter.close();
    expect(await readStreamText(biStream.readable)).toBe("bi-echo:hello-bi");

    const uniStream = await client.createUnidirectionalStream();
    const uniWriter = uniStream.getWriter();
    await uniWriter.write(utf8Encoder.encode("hello-uni"));
    await uniWriter.close();
    expect(await serverUniPromise.promise).toBe("hello-uni");

    await client.sendDatagram(utf8Encoder.encode("ping-dg"));
    const clientDatagramReader = client.incomingDatagrams.getReader();
    try {
      const reply = await clientDatagramReader.read();
      expect(reply.done).toBe(false);
      if (!reply.done) {
        expect(utf8Decoder.decode(reply.value)).toBe("dg-echo:ping-dg");
      }
    } finally {
      clientDatagramReader.releaseLock();
    }
  });

  test("rejects with QUICStreamError when opening streams on a disposed connection", async () => {
    const fixture = await getSelfSignedCertificate();
    await using server = await serve({
      hostname: "127.0.0.1",
      tls: {
        certPEM: fixture.certificatePEM,
        keyPEM: fixture.privateKeyPEM,
        alpnProtocols: ["stream-error/1"],
      },
      async onConnection(connection: QUICConnection): Promise<void> {
        await connection[Symbol.asyncDispose]();
      },
    });

    const client = await connect({
      hostname: server.hostname,
      port: server.port,
      tls: {
        serverName: "localhost",
        caCertsPEM: [fixture.authorityPEM],
        alpnProtocols: ["stream-error/1"],
      },
    });
    await client[Symbol.asyncDispose]();

    await assertRejects(() => client.createBidirectionalStream(), QUICStreamError);
    await assertRejects(() => client.createUnidirectionalStream(), QUICStreamError);
    await assertRejects(() => client.sendDatagram(new Uint8Array([1, 2, 3])), QUICStreamError);
  });

  test("rejects duplicate UDP bind with QUICBindError and invalid PEM with TLSError", async () => {
    const fixture = await getSelfSignedCertificate();
    await using firstServer = await serve({
      hostname: "127.0.0.1",
      tls: {
        certPEM: fixture.certificatePEM,
        keyPEM: fixture.privateKeyPEM,
      },
      onConnection(): void {},
    });

    await assertRejects(
      () =>
        serve({
          hostname: "127.0.0.1",
          port: firstServer.port,
          tls: {
            certPEM: fixture.certificatePEM,
            keyPEM: fixture.privateKeyPEM,
          },
          onConnection(): void {},
        }),
      QUICBindError,
    );

    await assertRejects(
      () =>
        serve({
          hostname: "127.0.0.1",
          tls: {
            certPEM: "invalid-cert",
            keyPEM: "invalid-key",
          },
          onConnection(): void {},
        }),
      TLSError,
    );
  });
});
