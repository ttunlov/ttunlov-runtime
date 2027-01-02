/**
 * Loopback tests for `ttunlov:net/http` covering HTTP/1.1 and HTTP/2 request/response handling,
 * streaming bodies, handler error conversion, TLS + HTTP/3 dual-bind `Alt-Svc`, and bind conflicts.
 */
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { HTTPBindError, serve } from "ttunlov:net/http";
import { TLSError } from "ttunlov:net/tls";
import { serve as serveUDP } from "ttunlov:net/udp";
import { join } from "ttunlov:platform/path";
import { isPlainRecord } from "ttunlov:shared/values";
import { getHostTemplateDirectoryArguments, getTtunlovBinaryPath } from "ttunlov:test/_internal";
import { assert, assertRejects, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import { getSelfSignedCertificate } from "./tls-helpers.spec.ts";

const utf8Encoder = new TextEncoder();

describe("ttunlov:net/http", () => {
  test("handles GET, POST body echo, query parameters, and custom headers", async () => {
    await using server = await serve({
      hostname: "127.0.0.1",
      port: 0,
      async onRequest(request: Request): Promise<Response> {
        const url = new URL(request.url);
        if (request.method === "POST" && url.pathname === "/echo") {
          const body = await request.text();
          return new Response(body.toUpperCase(), {
            status: 201,
            headers: {
              "content-type": "text/plain; charset=utf-8",
              "x-echo-header": request.headers.get("x-test-header") ?? "missing",
              "x-query-value": url.searchParams.get("tag") ?? "none",
            },
          });
        }
        return Response.json({ method: request.method, path: url.pathname });
      },
    });

    expect(server.hostname).toBe("127.0.0.1");
    expect(server.port).toBeGreaterThan(0);

    const getResponse = await fetch(`http://${server.hostname}:${server.port}/status`);
    expect(getResponse.status).toBe(200);
    expect(await getResponse.json()).toEqual({ method: "GET", path: "/status" });

    const postResponse = await fetch(`http://${server.hostname}:${server.port}/echo?tag=alpha`, {
      method: "POST",
      headers: { "x-test-header": "custom-value" },
      body: "hello http",
    });
    expect(postResponse.status).toBe(201);
    expect(postResponse.headers.get("x-echo-header")).toBe("custom-value");
    expect(postResponse.headers.get("x-query-value")).toBe("alpha");
    expect(await postResponse.text()).toBe("HELLO HTTP");
  });

  test("streams chunked response bodies incrementally", async () => {
    await using server = await serve({
      hostname: "127.0.0.1",
      onRequest(): Response {
        const chunks = ["chunk-one|", "chunk-two|", "chunk-three"];
        let index = 0;
        const bodyStream = new ReadableStream<Uint8Array>({
          pull(controller): void {
            const nextChunk = chunks[index];
            index += 1;
            if (nextChunk === undefined) {
              controller.close();
              return;
            }
            controller.enqueue(utf8Encoder.encode(nextChunk));
          },
        });
        return new Response(bodyStream, {
          status: 200,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      },
    });

    const response = await fetch(`http://${server.hostname}:${server.port}/stream`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("chunk-one|chunk-two|chunk-three");
  });

  test("converts thrown handler errors into HTTP 500 responses", async () => {
    await using server = await serve({
      hostname: "127.0.0.1",
      onRequest(): Response {
        throw new Error("handler boom");
      },
    });

    const response = await fetch(`http://${server.hostname}:${server.port}/fail`);
    expect(response.status).toBe(500);
  });

  test("fails fast with HTTPBindError when TCP or co-bound UDP port is occupied", async () => {
    await using existingHTTP = await serve({
      hostname: "127.0.0.1",
      onRequest(): Response {
        return new Response("ok");
      },
    });

    await assertRejects(
      () =>
        serve({
          hostname: "127.0.0.1",
          port: existingHTTP.port,
          onRequest(): Response {
            return new Response("conflict");
          },
        }),
      HTTPBindError,
    );

    const fixture = await getSelfSignedCertificate();
    await using occupiedUDP = await serveUDP({
      hostname: "127.0.0.1",
      onDatagram(): void {},
    });

    await assertRejects(
      () =>
        serve({
          hostname: "127.0.0.1",
          port: occupiedUDP.port,
          tls: {
            certPEM: fixture.certificatePEM,
            keyPEM: fixture.privateKeyPEM,
          },
          onRequest(): Response {
            return new Response("udp-conflict");
          },
        }),
      HTTPBindError,
    );
  });

  test("rejects invalid TLS server credentials with TLSError", async () => {
    await assertRejects(
      () =>
        serve({
          hostname: "127.0.0.1",
          tls: {
            certPEM: "invalid-cert",
            keyPEM: "invalid-key",
          },
          onRequest(): Response {
            return new Response("never");
          },
        }),
      TLSError,
    );
  });

  test("advertises HTTP/3 Alt-Svc over TLS dual-bind and serves fetch requests", async () => {
    const fixture = await getSelfSignedCertificate();
    await using server = await serve({
      hostname: "127.0.0.1",
      tls: {
        certPEM: fixture.certificatePEM,
        keyPEM: fixture.privateKeyPEM,
      },
      onRequest(request: Request): Response {
        return Response.json({ url: request.url, method: request.method });
      },
    });

    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-http-tls-",
    });
    const scriptPath = join(temporaryDirectory.path, "fetch-tls.ts");
    const targetURL = `https://127.0.0.1:${server.port}/tls-check`;
    await writeText(
      scriptPath,
      [
        `const response = await fetch(${JSON.stringify(targetURL)});`,
        'const altService = response.headers.get("alt-svc") ?? "";',
        "const body = await response.text();",
        "console.log(JSON.stringify({ status: response.status, altService, body }));",
        "",
      ].join("\n"),
    );

    const templateArgs = await getHostTemplateDirectoryArguments();
    const childOutput = await exec(getTtunlovBinaryPath(), {
      arguments: ["run", ...templateArgs, scriptPath],
      environment: {
        TTUNLOV_TEST_EXTRA_CA_CERTIFICATE_PATH: fixture.authorityPath,
      },
    });
    assert(childOutput.success, `child fetch failed: ${childOutput.stderrText()}`);

    const parsed: unknown = JSON.parse(childOutput.stdoutText().trim());
    expect(isPlainRecord(parsed)).toBe(true);
    if (isPlainRecord(parsed)) {
      expect(parsed["status"]).toBe(200);
      expect(parsed["altService"]).toContain(`h3=":${server.port}"`);
      expect(parsed["body"]).toContain("/tls-check");
    }
  });
});
