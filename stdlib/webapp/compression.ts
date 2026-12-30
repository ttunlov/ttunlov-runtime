/**
 * `ttunlov:webapp/compression`: HTTP response compression middleware
 * (`createCompressionMiddleware`, `withCompression`) and low-level helpers
 * (`negotiateCompressionEncoding`, `compressResponse`) backed by Web
 * `CompressionStream` and `ttunlov:text/media-types`.
 */

import type { Middleware } from "ttunlov:webapp/middleware";
import type { RequestContext } from "ttunlov:webapp/request";
import type { EndpointCallback } from "ttunlov:webapp/router";
import { HTTP_METHOD } from "ttunlov:net/_http/types";
import { isTextMediaType } from "ttunlov:text/media-types";
import { appendVary } from "ttunlov:webapp/_internal";

/**
 * Supported HTTP `Content-Encoding` values backed by Web `CompressionStream`.
 *
 * @example
 * ```ts
 * import { COMPRESSION_ENCODING } from "ttunlov:webapp/compression";
 *
 * const encoding = COMPRESSION_ENCODING.gzip;
 * ```
 */
export const COMPRESSION_ENCODING = {
  deflate: "deflate",
  gzip: "gzip",
} as const;

/**
 * Union of supported HTTP compression encodings derived from
 * `COMPRESSION_ENCODING`.
 *
 * @example
 * ```ts
 * import { COMPRESSION_ENCODING, type CompressionEncoding } from "ttunlov:webapp/compression";
 *
 * const encoding: CompressionEncoding = COMPRESSION_ENCODING.gzip;
 * ```
 */
export type CompressionEncoding = (typeof COMPRESSION_ENCODING)[keyof typeof COMPRESSION_ENCODING];

/**
 * Configuration options for `createCompressionMiddleware()`.
 *
 * @example
 * ```ts
 * import { COMPRESSION_ENCODING, type CompressionOptions } from "ttunlov:webapp/compression";
 *
 * const options: CompressionOptions = {
 *   encodings: [COMPRESSION_ENCODING.gzip],
 *   minimumBytes: 512,
 * };
 * ```
 */
export interface CompressionOptions {
  /** Preferred encodings in priority order (default: `[gzip, deflate]`). */
  readonly encodings?: readonly CompressionEncoding[];
  /** Minimum known `Content-Length` in bytes required to compress (default: `1024`). */
  readonly minimumBytes?: number;
  /** Optional predicate overriding default compressibility checks. */
  readonly shouldCompress?: (response: Response, context: RequestContext) => boolean;
}

const DEFAULT_ENCODINGS: readonly CompressionEncoding[] = [
  COMPRESSION_ENCODING.gzip,
  COMPRESSION_ENCODING.deflate,
];
const DEFAULT_MINIMUM_BYTES = 1024;

function parseQualityValue(parameters: readonly string[]): number {
  for (const parameter of parameters) {
    const trimmed = parameter.trim().toLowerCase();
    if (trimmed.startsWith("q=")) {
      const parsed = Number(trimmed.slice(2).trim());
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
        return parsed;
      }
      return 0;
    }
  }
  return 1;
}

function isDefaultCompressibleResponse(response: Response): boolean {
  const contentType = response.headers.get("content-type");
  if (contentType === null || contentType.length === 0) {
    return false;
  }
  const essence = (contentType.split(";")[0] ?? "").trim().toLowerCase();
  if (essence === "text/event-stream") {
    return false;
  }
  return isTextMediaType(essence);
}

/**
 * Parses an HTTP `Accept-Encoding` header using `q`-value weighting
 * and returns the best supported `CompressionEncoding`, or `null` when none is
 * acceptable.
 *
 * @param acceptEncodingHeader Raw `Accept-Encoding` header value, or `null`.
 * @param supported Supported encodings in server preference order (default: `[gzip, deflate]`).
 * @returns Best matching `CompressionEncoding`, or `null`.
 *
 * @example
 * ```ts
 * import { negotiateCompressionEncoding } from "ttunlov:webapp/compression";
 *
 * const encoding = negotiateCompressionEncoding("deflate;q=0.5, gzip;q=1.0");
 * ```
 */
export function negotiateCompressionEncoding(
  acceptEncodingHeader: string | null,
  supported: readonly CompressionEncoding[] = DEFAULT_ENCODINGS,
): CompressionEncoding | null {
  if (
    acceptEncodingHeader === null ||
    acceptEncodingHeader.length === 0 ||
    supported.length === 0
  ) {
    return null;
  }

  const weights = new Map<string, number>();
  let wildcardWeight: number | undefined;

  for (const entry of acceptEncodingHeader.split(",")) {
    const parts = entry.split(";");
    const token = (parts[0] ?? "").trim().toLowerCase();
    if (token.length === 0) {
      continue;
    }
    const weight = parseQualityValue(parts.slice(1));
    if (token === "*") {
      wildcardWeight = weight;
    } else {
      const existingWeight = weights.get(token);
      if (existingWeight === undefined || weight > existingWeight) {
        weights.set(token, weight);
      }
    }
  }

  let bestEncoding: CompressionEncoding | null = null;
  let bestWeight = 0;

  for (const candidate of supported) {
    const explicitWeight = weights.get(candidate);
    const effectiveWeight = explicitWeight === undefined ? (wildcardWeight ?? 0) : explicitWeight;
    if (effectiveWeight > bestWeight) {
      bestWeight = effectiveWeight;
      bestEncoding = candidate;
    }
  }

  return bestEncoding;
}

/**
 * Compresses `response`'s body stream using Web `CompressionStream`, setting
 * `Content-Encoding`, removing stale `Content-Length`, weakening strong `ETag`
 * headers, and appending `Vary: Accept-Encoding`.
 *
 * @param response Original Web Fetch `Response`.
 * @param encoding Compression algorithm (`"gzip"` or `"deflate"`).
 * @returns Compressed `Response` (or original `response` when `response.body === null`).
 *
 * @example
 * ```ts
 * import { COMPRESSION_ENCODING, compressResponse } from "ttunlov:webapp/compression";
 *
 * const compressed = compressResponse(new Response("hello".repeat(500)), COMPRESSION_ENCODING.gzip);
 * ```
 */
export function compressResponse(response: Response, encoding: CompressionEncoding): Response {
  if (response.body === null) {
    return response;
  }

  const headers = new Headers(response.headers);
  headers.set("content-encoding", encoding);
  headers.delete("content-length");
  appendVary(headers, "Accept-Encoding");

  const etag = headers.get("etag");
  if (etag !== null && !etag.startsWith("W/")) {
    headers.set("etag", `W/${etag}`);
  }

  const compressedBody = response.body.pipeThrough(new CompressionStream(encoding));
  return new Response(compressedBody, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
}

/**
 * Creates endpoint middleware that negotiates `Accept-Encoding` and compresses
 * eligible responses via Web `CompressionStream`.
 *
 * Automatically skips `HEAD`, `204`/`304`, empty bodies, `text/event-stream`,
 * already-encoded responses, `Cache-Control: no-transform`, non-textual binary
 * media types, and known `Content-Length` payloads below `minimumBytes`.
 *
 * @param options Compression encoding preference, threshold, and optional filter.
 * @returns Composable endpoint middleware.
 * @throws `RangeError` If `minimumBytes` is negative or non-finite.
 *
 * @example
 * ```ts
 * import { COMPRESSION_ENCODING, createCompressionMiddleware } from "ttunlov:webapp/compression";
 * import { useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 *
 * const router = defineRouter(
 *   useMiddleware(
 *     [createCompressionMiddleware({ encodings: [COMPRESSION_ENCODING.gzip], minimumBytes: 512 })],
 *     defineEndpoint("/data", () => Response.json({ body: "x".repeat(2048) })),
 *   ),
 * );
 * ```
 */
export function createCompressionMiddleware(
  options: CompressionOptions = {},
): Middleware<EndpointCallback> {
  const {
    encodings = DEFAULT_ENCODINGS,
    minimumBytes = DEFAULT_MINIMUM_BYTES,
    shouldCompress,
  } = options;

  if (!Number.isFinite(minimumBytes) || minimumBytes < 0) {
    throw new RangeError("Compression minimumBytes must be a non-negative finite number");
  }

  const supportedEncodings = [...encodings];

  return (callback) => {
    return async (context) => {
      const outcome = await callback(context);
      if (!(outcome instanceof Response)) {
        return outcome;
      }

      if (
        context.request.method === HTTP_METHOD.head ||
        outcome.body === null ||
        outcome.status === 204 ||
        outcome.status === 304 ||
        outcome.headers.has("content-encoding")
      ) {
        return outcome;
      }

      const cacheControl = outcome.headers.get("cache-control");
      if (cacheControl !== null && cacheControl.toLowerCase().includes("no-transform")) {
        return outcome;
      }

      const contentLengthHeader = outcome.headers.get("content-length");
      if (contentLengthHeader !== null) {
        const parsedLength = Number(contentLengthHeader);
        if (Number.isFinite(parsedLength) && parsedLength < minimumBytes) {
          return outcome;
        }
      }

      const isEligible =
        shouldCompress === undefined
          ? isDefaultCompressibleResponse(outcome)
          : shouldCompress(outcome, context);
      if (!isEligible) {
        return outcome;
      }

      const selectedEncoding = negotiateCompressionEncoding(
        context.request.headers.get("accept-encoding"),
        supportedEncodings,
      );
      if (selectedEncoding === null) {
        appendVary(outcome.headers, "Accept-Encoding");
        return outcome;
      }

      return compressResponse(outcome, selectedEncoding);
    };
  };
}

/**
 * Endpoint middleware applying default `gzip` / `deflate` response compression
 * (`minimumBytes: 1024`, textual media types excluding `text/event-stream`).
 *
 * @example
 * ```ts
 * import { withCompression } from "ttunlov:webapp/compression";
 * import { useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 *
 * const router = defineRouter(
 *   useMiddleware([withCompression], defineEndpoint("/doc", () => new Response("a".repeat(2048)))),
 * );
 * ```
 */
export const withCompression: Middleware<EndpointCallback> = createCompressionMiddleware();
