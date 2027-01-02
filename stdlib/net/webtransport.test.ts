/**
 * Loopback tests for `ttunlov:net/webtransport` covering upgrade validation and HTTP/3
 * `WebTransport` session round-trips over bidirectional streams, unidirectional streams,
 * and datagrams.
 */
import { readStreamText } from "ttunlov:bytes/buffer";
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { serve } from "ttunlov:net/http";
import { upgradeWebTransport, WebTransportUpgradeError } from "ttunlov:net/webtransport";
import { join } from "ttunlov:platform/path";
import { isPlainRecord } from "ttunlov:shared/values";
import { getHostTemplateDirectoryArguments, getTtunlovBinaryPath } from "ttunlov:test/_internal";
import { assert, assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import { getSelfSignedCertificate } from "./tls-helpers.spec.ts";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

describe("ttunlov:net/webtransport", () => {
  test("throws WebTransportUpgradeError for requests outside ttunlov:net/http", () => {
    const syntheticRequest = new Request("https://127.0.0.1/wt");
    assertThrows(() => upgradeWebTransport(syntheticRequest), WebTransportUpgradeError);
  });

  test("rejects plaintext HTTP requests with WebTransportUpgradeError", async () => {
    await using server = await serve({
      hostname: "127.0.0.1",
      onRequest(request: Request): Response {
        try {
          const { response } = upgradeWebTransport(request);
          return response;
        } catch (error: unknown) {
          if (error instanceof WebTransportUpgradeError) {
            return new Response(error.message, { status: 400 });
          }
          throw error;
        }
      },
    });

    const response = await fetch(`http://${server.hostname}:${server.port}/wt`);
    expect(response.status).toBe(400);
  });

  test("exchanges bidirectional streams, unidirectional streams, and datagrams over HTTP/3", async () => {
    const fixture = await getSelfSignedCertificate();
    const serverUniPromise = Promise.withResolvers<string>();

    await using server = await serve({
      hostname: "127.0.0.1",
      tls: {
        certPEM: fixture.certificatePEM,
        keyPEM: fixture.privateKeyPEM,
      },
      onRequest(request: Request): Response {
        const url = new URL(request.url);
        if (url.pathname !== "/wt") {
          return new Response("Not Found", { status: 404 });
        }
        const { session, response } = upgradeWebTransport(request);
        void (async (): Promise<void> => {
          await session.ready;

          const echoBiStream = async (): Promise<void> => {
            const reader = session.incomingBidirectionalStreams.getReader();
            try {
              const firstStream = await reader.read();
              if (!firstStream.done) {
                const payload = await readStreamText(firstStream.value.readable);
                const writer = firstStream.value.writable.getWriter();
                await writer.write(utf8Encoder.encode(`wt-bi:${payload}`));
                await writer.close();
              }
            } finally {
              reader.releaseLock();
            }
          };

          const readUniStream = async (): Promise<void> => {
            const reader = session.incomingUnidirectionalStreams.getReader();
            try {
              const firstStream = await reader.read();
              if (!firstStream.done) {
                serverUniPromise.resolve(await readStreamText(firstStream.value));
              }
            } finally {
              reader.releaseLock();
            }
          };

          const echoDatagram = async (): Promise<void> => {
            const reader = session.datagrams.readable.getReader();
            const writer = session.datagrams.writable.getWriter();
            try {
              const firstDatagram = await reader.read();
              if (!firstDatagram.done) {
                const payload = utf8Decoder.decode(firstDatagram.value);
                await writer.write(utf8Encoder.encode(`wt-dg:${payload}`));
              }
            } finally {
              reader.releaseLock();
              writer.releaseLock();
            }
          };

          await Promise.race([
            Promise.all([echoBiStream(), readUniStream(), echoDatagram()]),
            session.closed,
          ]);
        })();
        return response;
      },
    });

    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-webtransport-",
    });
    const clientScriptPath = join(temporaryDirectory.path, "webtransport-client.ts");
    const targetURL = `https://127.0.0.1:${server.port}/wt`;
    await writeText(
      clientScriptPath,
      [
        "const encoder = new TextEncoder();",
        "const decoder = new TextDecoder();",
        `const transport = new WebTransport(${JSON.stringify(targetURL)});`,
        "await transport.ready;",
        "const biStream = await transport.createBidirectionalStream();",
        "const biWriter = biStream.writable.getWriter();",
        'await biWriter.write(encoder.encode("hello-bi"));',
        "await biWriter.close();",
        "const biReader = biStream.readable.getReader();",
        "const biChunks: Uint8Array[] = [];",
        "for (;;) {",
        "  const step = await biReader.read();",
        "  if (step.done) {",
        "    break;",
        "  }",
        "  biChunks.push(step.value);",
        "}",
        "biReader.releaseLock();",
        "const biReply = decoder.decode(await new Blob(biChunks).arrayBuffer());",
        "const uniStream = await transport.createUnidirectionalStream();",
        "const uniWriter = uniStream.getWriter();",
        'await uniWriter.write(encoder.encode("hello-uni"));',
        "await uniWriter.close();",
        "const dgWriter = transport.datagrams.writable.getWriter();",
        'await dgWriter.write(encoder.encode("hello-dg"));',
        "dgWriter.releaseLock();",
        "const dgReader = transport.datagrams.readable.getReader();",
        "const firstDatagram = await dgReader.read();",
        "dgReader.releaseLock();",
        'const dgReply = firstDatagram.done ? "" : decoder.decode(firstDatagram.value);',
        'transport.close({ closeCode: 0, reason: "done" });',
        "await transport.closed;",
        "console.log(JSON.stringify({ biReply, dgReply }));",
        "",
      ].join("\n"),
    );

    const templateArgs = await getHostTemplateDirectoryArguments();
    const childOutput = await exec(getTtunlovBinaryPath(), {
      arguments: ["run", ...templateArgs, clientScriptPath],
      environment: {
        TTUNLOV_TEST_EXTRA_CA_CERTIFICATE_PATH: fixture.authorityPath,
      },
    });
    assert(childOutput.success, `child WebTransport failed: ${childOutput.stderrText()}`);

    const parsed: unknown = JSON.parse(childOutput.stdoutText().trim());
    expect(isPlainRecord(parsed)).toBe(true);
    if (isPlainRecord(parsed)) {
      expect(parsed["biReply"]).toBe("wt-bi:hello-bi");
      expect(parsed["dgReply"]).toBe("wt-dg:hello-dg");
    }
    expect(await serverUniPromise.promise).toBe("hello-uni");
  });
});
