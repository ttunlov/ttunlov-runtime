/** Parses fetch URLs and tracks cached HTTP alternative service endpoints.
 *
 * @module ttunlov:web/_fetch/alt-svc
 * @internal
 */

import { parseNetworkURL } from "ttunlov:platform/url";

import type { HTTPHeaderPair } from "./types.ts";

const DEFAULT_ALT_SVC_MAX_AGE_SECONDS = 86_400;

/** Cached alternative service entry for an origin. */
export interface AltSvcEntry {
  readonly expiresAtMilliseconds: number;
  readonly host: string | null;
  readonly port: number;
}

/** Parsed fetch URL fields passed to the native bridge. */
export interface ParsedFetchUrl {
  readonly host: string;
  readonly hostHeader: string;
  readonly isTls: boolean;
  readonly originKey: string;
  readonly port: number;
  readonly url: string;
}

const altSvcCache = new Map<string, AltSvcEntry>();

/** Validates and decomposes a fetch URL into host, port, TLS, and origin fields. */
export function parseFetchUrlParts(rawUrl: string): ParsedFetchUrl {
  const parsed = parseNetworkURL(rawUrl, {
    allowedProtocols: ["http:", "https:"],
    createError: (message) => new TypeError(message),
    requireHost: true,
    secureProtocols: ["https:"],
  });
  const scheme = parsed.protocol.slice(0, -1).toLowerCase();
  return {
    url: parsed.href,
    host: parsed.hostname,
    port: parsed.port,
    isTls: parsed.isSecure,
    hostHeader: parsed.hostHeader,
    originKey: `${scheme}://${parsed.hostname.toLowerCase()}:${parsed.port}`,
  };
}

function parseH3AltSvc(headerValue: string): AltSvcEntry | null {
  const candidates = headerValue.split(",");
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    if (candidate === undefined) {
      continue;
    }
    const parts = candidate.split(";").map((part) => part.trim());
    const protocolPart = parts[0];
    if (protocolPart === undefined) {
      continue;
    }
    const equalsIndex = protocolPart.indexOf("=");
    if (equalsIndex < 0) {
      continue;
    }
    const protocol = protocolPart.slice(0, equalsIndex).trim().toLowerCase();
    if (protocol !== "h3") {
      continue;
    }
    const authority = protocolPart
      .slice(equalsIndex + 1)
      .trim()
      .replaceAll(/^"|"$/gu, "");
    const colonIndex = authority.lastIndexOf(":");
    if (colonIndex < 0) {
      continue;
    }
    const port = Number(authority.slice(colonIndex + 1));
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
      continue;
    }
    const cleanedHost = authority.slice(0, colonIndex).replaceAll(/^\[|\]$/gu, "");
    let maxAgeSeconds = DEFAULT_ALT_SVC_MAX_AGE_SECONDS;
    for (let parameterIndex = 1; parameterIndex < parts.length; parameterIndex += 1) {
      const parameter = parts[parameterIndex];
      if (parameter === undefined) {
        continue;
      }
      const paramEquals = parameter.indexOf("=");
      if (paramEquals < 0) {
        continue;
      }
      const key = parameter.slice(0, paramEquals).trim().toLowerCase();
      const rawValue = parameter.slice(paramEquals + 1).trim();
      if (key === "ma" && /^\d+$/u.test(rawValue)) {
        maxAgeSeconds = Number(rawValue);
      }
    }
    if (maxAgeSeconds === 0) {
      return null;
    }
    return {
      host: cleanedHost.length === 0 ? null : cleanedHost,
      port,
      expiresAtMilliseconds: Date.now() + maxAgeSeconds * 1000,
    };
  }
  return null;
}

/** Updates the cached alternative service entry from response headers. */
export function recordAltSvcHeaders(originKey: string, headers: readonly HTTPHeaderPair[]): void {
  for (let index = 0; index < headers.length; index += 1) {
    const pair = headers[index];
    if (pair === undefined || pair.name.toLowerCase() !== "alt-svc") {
      continue;
    }
    const entry = parseH3AltSvc(pair.value);
    if (entry !== null) {
      altSvcCache.set(originKey, entry);
    } else if (pair.value.trim().toLowerCase() === "clear") {
      altSvcCache.delete(originKey);
    }
  }
}

/** Returns a non-expired cached alternative service entry for the origin or `null`. */
export function lookupAltSvc(originKey: string): AltSvcEntry | null {
  const entry = altSvcCache.get(originKey);
  if (entry === undefined) {
    return null;
  }
  if (entry.expiresAtMilliseconds > Date.now()) {
    return entry;
  }
  altSvcCache.delete(originKey);
  return null;
}
