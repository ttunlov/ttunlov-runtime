/**
 * Tests for `ttunlov:platform/url` parsing, validation, resolution, formatting, and `file:` URL conversions.
 */
import { getOperatingSystem, OPERATING_SYSTEM } from "ttunlov:platform/operating-system";
import { PathError } from "ttunlov:platform/path";
import {
  formatDataURL,
  fromFileURL,
  hasURLScheme,
  isSameOrigin,
  isSecureURL,
  joinPathname,
  parseNetworkURL,
  resolveBaseURL,
  resolveContainedURL,
  resolveURL,
  toFileURL,
  toURL,
  tryParseURL,
} from "ttunlov:platform/url";
import { assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const isWindows = getOperatingSystem() === OPERATING_SYSTEM.windows;

describe("ttunlov:platform/url", () => {
  test("toFileURL and fromFileURL round-trip encoded paths and reject invalid inputs", () => {
    const samplePath = isWindows
      ? "C:\\tmp\\hello world\\file#1.txt"
      : "/tmp/hello world/file#1.txt";
    const fileURL = toFileURL(samplePath);
    expect(fileURL.protocol).toBe("file:");
    expect(fromFileURL(fileURL)).toBe(samplePath);
    expect(fromFileURL(fileURL.href)).toBe(samplePath);

    assertThrows(() => toFileURL("relative/path.txt"), PathError);
    assertThrows(() => fromFileURL("not-a-url"), PathError);
    assertThrows(() => fromFileURL("https://example.com/file.txt"), PathError);
    assertThrows(() => fromFileURL("file://remote-host/tmp/file.txt"), PathError);
  });

  test("toURL and tryParseURL normalize strings and URL instances", () => {
    const existing = new URL("https://example.com/docs");
    expect(toURL(existing)).toBe(existing);
    expect(toURL("/items", "https://example.com/api/").href).toBe("https://example.com/items");
    expect(tryParseURL("https://example.com/ok")?.pathname).toBe("/ok");
    expect(tryParseURL("not a url")).toBeNull();
    assertThrows(() => toURL("not a url"), TypeError);
  });

  test("hasURLScheme, isSecureURL, and isSameOrigin classify URLs", () => {
    expect(hasURLScheme("https://example.com")).toBe(true);
    expect(hasURLScheme("file:///tmp/a.txt")).toBe(true);
    expect(hasURLScheme("custom+v1://host")).toBe(true);
    expect(hasURLScheme("/relative/path")).toBe(false);
    expect(hasURLScheme("123:invalid")).toBe(false);

    expect(isSecureURL("https://example.com")).toBe(true);
    expect(isSecureURL("wss://example.com/ws")).toBe(true);
    expect(isSecureURL("http://example.com")).toBe(false);
    expect(isSecureURL("invalid")).toBe(false);

    expect(isSameOrigin("https://example.com/a", "https://example.com/b")).toBe(true);
    expect(isSameOrigin("https://example.com/a", "http://example.com/a")).toBe(false);
    expect(isSameOrigin("file:///tmp/a", "file:///tmp/b")).toBe(false);
    expect(isSameOrigin("not-a-url", "https://example.com")).toBe(false);
  });

  test("joinPathname, resolveURL, resolveContainedURL, and resolveBaseURL resolve paths safely", () => {
    expect(joinPathname()).toBe("/");
    expect(joinPathname("/", "")).toBe("/");
    expect(joinPathname("/api/", "/v1/", "users/42/")).toBe("/api/v1/users/42");

    expect(resolveURL("child.js", "https://example.com/app/").href).toBe(
      "https://example.com/app/child.js",
    );
    expect(resolveContainedURL("icons/logo.svg", "https://example.com/assets")?.href).toBe(
      "https://example.com/assets/icons/logo.svg",
    );
    expect(resolveContainedURL("../secret.txt", "https://example.com/assets/")).toBeNull();
    expect(resolveContainedURL("https://evil.example/a", "https://example.com/assets/")).toBeNull();

    expect(resolveBaseURL("https://example.com/api").href).toBe("https://example.com/api");
    assertThrows(() => resolveBaseURL(), TypeError);
  });

  test("parseNetworkURL validates protocols, fragments, hosts, and IPv6 authorities", () => {
    const httpParts = parseNetworkURL("https://[::1]:8443/v1?x=1", {
      allowedProtocols: ["http:", "https:"],
      secureProtocols: ["https:"],
      requireHost: true,
    });
    expect(httpParts).toEqual({
      authority: "[::1]:8443",
      href: "https://[::1]:8443/v1?x=1",
      hostHeader: "[::1]:8443",
      hostname: "::1",
      isSecure: true,
      pathAndQuery: "/v1?x=1",
      port: 8443,
      protocol: "https:",
    });

    const defaultPort = parseNetworkURL("ws://example.com/chat", {
      allowedProtocols: ["ws:", "wss:"],
      secureProtocols: ["wss:"],
      rejectHash: true,
    });
    expect(defaultPort.port).toBe(80);
    expect(defaultPort.hostHeader).toBe("example.com");
    expect(defaultPort.isSecure).toBe(false);

    assertThrows(
      () =>
        parseNetworkURL("ftp://example.com", {
          allowedProtocols: ["http:", "https:"],
          secureProtocols: ["https:"],
        }),
      TypeError,
    );
    assertThrows(
      () =>
        parseNetworkURL("wss://example.com/chat#frag", {
          allowedProtocols: ["ws:", "wss:"],
          secureProtocols: ["wss:"],
          rejectHash: true,
        }),
      TypeError,
    );
  });

  test("formatDataURL encodes bytes with default and explicit media types", () => {
    const bytes = new TextEncoder().encode("hello");
    expect(formatDataURL(bytes, "text/plain")).toBe("data:text/plain;base64,aGVsbG8=");
    expect(formatDataURL(bytes)).toBe("data:application/octet-stream;base64,aGVsbG8=");
    expect(formatDataURL(bytes, "")).toBe("data:application/octet-stream;base64,aGVsbG8=");
  });
});
