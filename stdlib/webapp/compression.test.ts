/**
 * Unit tests for `ttunlov:webapp/compression`: `negotiateCompressionEncoding`,
 * `compressResponse`, `createCompressionMiddleware`, and `withCompression`.
 */

import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import {
  COMPRESSION_ENCODING,
  compressResponse,
  createCompressionMiddleware,
  negotiateCompressionEncoding,
  withCompression,
} from "ttunlov:webapp/compression";
import { useMiddleware } from "ttunlov:webapp/middleware";
import { defineEndpoint, defineRouter, defineStream } from "ttunlov:webapp/router";
import { createWebApp } from "ttunlov:webapp/server";

async function decompressText(response: Response, encoding: "gzip" | "deflate"): Promise<string> {
  if (response.body === null) {
    throw new Error("Expected compressed response body to be non-null");
  }
  const decompressed = response.body.pipeThrough(new DecompressionStream(encoding));
  return await new Response(decompressed).text();
}

describe("ttunlov:webapp/compression", () => {
  test("negotiateCompressionEncoding respects q-values, rejection, wildcard, and preference order", () => {
    expect(negotiateCompressionEncoding(null)).toBeNull();
    expect(negotiateCompressionEncoding("")).toBeNull();
    expect(negotiateCompressionEncoding("gzip, deflate")).toBe(COMPRESSION_ENCODING.gzip);
    expect(negotiateCompressionEncoding("gzip;q=0.4, deflate;q=0.9")).toBe(
      COMPRESSION_ENCODING.deflate,
    );
    expect(negotiateCompressionEncoding("gzip;q=0, deflate")).toBe(COMPRESSION_ENCODING.deflate);
    expect(negotiateCompressionEncoding("gzip;q=0, *;q=0.5")).toBe(COMPRESSION_ENCODING.deflate);
    expect(negotiateCompressionEncoding("*;q=0")).toBeNull();
    expect(negotiateCompressionEncoding("br, zstd")).toBeNull();
  });

  test("compressResponse compresses body stream, weakens strong ETag, and updates headers", async () => {
    const payload = "hello ttunlov compression! ".repeat(100);
    const original = new Response(payload, {
      headers: {
        "content-length": String(payload.length),
        "content-type": "text/plain; charset=utf-8",
        etag: '"abc123"',
      },
      status: 200,
    });

    const compressed = compressResponse(original, COMPRESSION_ENCODING.gzip);
    expect(compressed.headers.get("content-encoding")).toBe("gzip");
    expect(compressed.headers.get("content-length")).toBeNull();
    expect(compressed.headers.get("etag")).toBe('W/"abc123"');
    expect(compressed.headers.get("vary")).toBe("Accept-Encoding");
    expect(await decompressText(compressed, "gzip")).toBe(payload);
  });

  test("withCompression compresses eligible responses and skips small, binary, no-transform, and SSE responses", async () => {
    expect(() => createCompressionMiddleware({ minimumBytes: -1 })).toThrow(RangeError);

    const largeJSON = JSON.stringify({ data: "x".repeat(2048) });
    const router = defineRouter(
      useMiddleware(
        [withCompression],
        defineEndpoint("/large", () => {
          return new Response(largeJSON, {
            headers: {
              "content-length": String(largeJSON.length),
              "content-type": "application/json; charset=utf-8",
            },
          });
        }),
        defineEndpoint("/small", () => {
          return new Response("tiny", {
            headers: {
              "content-length": "4",
              "content-type": "text/plain; charset=utf-8",
            },
          });
        }),
        defineEndpoint("/binary", () => {
          return new Response(new Uint8Array(2048), {
            headers: {
              "content-length": "2048",
              "content-type": "image/png",
            },
          });
        }),
        defineEndpoint("/no-transform", () => {
          return new Response(largeJSON, {
            headers: {
              "cache-control": "public, no-transform",
              "content-length": String(largeJSON.length),
              "content-type": "application/json; charset=utf-8",
            },
          });
        }),
        defineStream("/events", async function* () {
          yield { data: { message: "hello" }, event: "ping" };
        }),
      ),
    );
    const app = createWebApp({ router });

    // Eligible JSON response is gzipped
    const compressed = await app.fetch("https://example.test/large", {
      headers: { "accept-encoding": "gzip, deflate" },
    });
    expect(compressed.headers.get("content-encoding")).toBe("gzip");
    expect(compressed.headers.get("vary")).toBe("Accept-Encoding");
    expect(await decompressText(compressed, "gzip")).toBe(largeJSON);

    // Unsupported Accept-Encoding leaves response uncompressed but sets Vary
    const uncompressed = await app.fetch("https://example.test/large", {
      headers: { "accept-encoding": "identity" },
    });
    expect(uncompressed.headers.get("content-encoding")).toBeNull();
    expect(uncompressed.headers.get("vary")).toBe("Accept-Encoding");
    expect(await uncompressed.text()).toBe(largeJSON);

    // Small payload skipped
    const small = await app.fetch("https://example.test/small", {
      headers: { "accept-encoding": "gzip" },
    });
    expect(small.headers.get("content-encoding")).toBeNull();

    // Binary image skipped
    const binary = await app.fetch("https://example.test/binary", {
      headers: { "accept-encoding": "gzip" },
    });
    expect(binary.headers.get("content-encoding")).toBeNull();

    // Cache-Control: no-transform skipped
    const noTransform = await app.fetch("https://example.test/no-transform", {
      headers: { "accept-encoding": "gzip" },
    });
    expect(noTransform.headers.get("content-encoding")).toBeNull();

    // SSE stream skipped
    const sse = await app.fetch("https://example.test/events", {
      headers: { "accept-encoding": "gzip" },
    });
    expect(sse.headers.get("content-encoding")).toBeNull();
    expect(await sse.text()).toContain("event: ping");
  });
});
